#!/usr/bin/env bash
set -euo pipefail

# Deploys the Vertex AI 429 Optimizer to Cloud Run, building directly from
# this repo's multi-stage Dockerfile. The Express backend authenticates to
# Vertex AI via the attached service account's Application Default Credentials
# -- no API key is used or stored.
#
# Resolves GOOGLE_CLOUD_PROJECT from the environment or active gcloud config,
# and automatically creates the dedicated least-privilege service account
# (granted only roles/aiplatform.user) if it does not yet exist.
#
# Usage:
#   ./deploy.sh
#   GOOGLE_CLOUD_PROJECT="your-gcp-project-id" DEPLOY_REGION="us-west1" ./deploy.sh
#
# Configurable environment variables:
#   GOOGLE_CLOUD_PROJECT         GCP project ID (default: active gcloud project)
#   GOOGLE_CLOUD_LOCATION        Vertex AI location (default: global)
#   DEPLOY_REGION                Cloud Run region (default: us-west1)
#   DEPLOY_SERVICE               Cloud Run service name (default: vertex-ai-429-optimizer)
#   DEPLOY_SERVICE_ACCOUNT       Service account email (default: vertex-ai-429-optimizer@${PROJECT}.iam.gserviceaccount.com)
#   DEPLOY_CPU                   Cloud Run vCPU allocation (default: 1)
#   DEPLOY_MEMORY                Cloud Run memory limit (default: 512Mi)
#   DEPLOY_MIN_INSTANCES         Minimum Cloud Run instances (default: 0)
#   DEPLOY_MAX_INSTANCES         Maximum Cloud Run instances (default: 10)
#   DEPLOY_CONCURRENCY           Max concurrent requests per instance (default: 40)
#   DEPLOY_TIMEOUT               Request timeout in seconds (default: 300)
#   DEPLOY_INGRESS               Cloud Run ingress setting (default: internal-and-cloud-load-balancing)
#   DEPLOY_ALLOW_UNAUTHENTICATED Allow unauthenticated access: true/false (default: true)
#   TRUST_PROXY_HOPS             Express trust-proxy hop count (default: 2 behind External Cloud Load Balancer + Cloud Run; set 1 for direct Cloud Run access)

PROJECT="${GOOGLE_CLOUD_PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}"
if [[ -z "${PROJECT}" || "${PROJECT}" == "(unset)" ]]; then
  echo "Error: GOOGLE_CLOUD_PROJECT is not set and no active gcloud project is configured." >&2
  echo "Run 'gcloud config set project <project-id>' or pass GOOGLE_CLOUD_PROJECT=<project-id> $0" >&2
  exit 1
fi

REGION="${DEPLOY_REGION:-us-west1}"
SERVICE="${DEPLOY_SERVICE:-vertex-ai-429-optimizer}"
VERTEX_LOCATION="${GOOGLE_CLOUD_LOCATION:-global}"
SERVICE_ACCOUNT="${DEPLOY_SERVICE_ACCOUNT:-vertex-ai-429-optimizer@${PROJECT}.iam.gserviceaccount.com}"

# Ensure the dedicated service account exists and has least-privilege
# Vertex AI User permissions (retrying IAM binding for eventual consistency).
if ! gcloud iam service-accounts describe "${SERVICE_ACCOUNT}" --project "${PROJECT}" >/dev/null 2>&1; then
  if [[ "${SERVICE_ACCOUNT}" != *"@${PROJECT}.iam.gserviceaccount.com" ]]; then
    echo "Error: Service account '${SERVICE_ACCOUNT}' does not exist and cannot be auto-created outside ${PROJECT}.iam.gserviceaccount.com." >&2
    exit 1
  fi
  SA_NAME="${SERVICE_ACCOUNT%@*}"
  echo "Creating service account ${SERVICE_ACCOUNT}..."
  gcloud iam service-accounts create "${SA_NAME}" \
    --project "${PROJECT}" \
    --display-name "Vertex AI 429 Optimizer (Cloud Run)"
fi

if [[ "${SERVICE_ACCOUNT}" == *"@${PROJECT}.iam.gserviceaccount.com" ]]; then
  echo "Ensuring roles/aiplatform.user on ${SERVICE_ACCOUNT}..."
  for attempt in 1 2 3 4 5; do
    if gcloud projects add-iam-policy-binding "${PROJECT}" \
      --member "serviceAccount:${SERVICE_ACCOUNT}" \
      --role "roles/aiplatform.user" \
      --condition=None >/dev/null; then
      break
    fi
    if [[ "${attempt}" -eq 5 ]]; then
      echo "Error: Failed to bind roles/aiplatform.user to ${SERVICE_ACCOUNT} after 5 attempts." >&2
      exit 1
    fi
    echo "Waiting for IAM propagation (attempt ${attempt}/5)..."
    sleep 3
  done
fi

CPU="${DEPLOY_CPU:-1}"
MEMORY="${DEPLOY_MEMORY:-512Mi}"
MIN_INSTANCES="${DEPLOY_MIN_INSTANCES:-0}"
MAX_INSTANCES="${DEPLOY_MAX_INSTANCES:-10}"
CONCURRENCY="${DEPLOY_CONCURRENCY:-40}"
TIMEOUT="${DEPLOY_TIMEOUT:-300}"
INGRESS="${DEPLOY_INGRESS:-internal-and-cloud-load-balancing}"
TRUST_PROXY_HOPS="${TRUST_PROXY_HOPS:-2}"

# Set DEPLOY_ALLOW_UNAUTHENTICATED=false for private deployments (e.g., behind
# Cloud IAP or an IAM-authenticated Cloud Load Balancer).
ALLOW_UNAUTHENTICATED="${DEPLOY_ALLOW_UNAUTHENTICATED:-true}"
AUTH_FLAG="--allow-unauthenticated"
if [[ "${ALLOW_UNAUTHENTICATED}" != "true" ]]; then
  AUTH_FLAG="--no-allow-unauthenticated"
fi

gcloud run deploy "${SERVICE}" \
  --project "${PROJECT}" \
  --region "${REGION}" \
  --source . \
  --service-account "${SERVICE_ACCOUNT}" \
  "${AUTH_FLAG}" \
  --ingress "${INGRESS}" \
  --cpu "${CPU}" \
  --memory "${MEMORY}" \
  --min-instances "${MIN_INSTANCES}" \
  --max-instances "${MAX_INSTANCES}" \
  --concurrency "${CONCURRENCY}" \
  --timeout "${TIMEOUT}" \
  --set-env-vars "GOOGLE_CLOUD_PROJECT=${PROJECT},GOOGLE_CLOUD_LOCATION=${VERTEX_LOCATION},TRUST_PROXY_HOPS=${TRUST_PROXY_HOPS}"
