import { useCallback, useEffect, useRef, useState } from 'react';
import { AVAILABLE_MODELS, FALLBACK_MODEL } from '../lib/constants';

export interface UseServerConfigOptions {
  initialModel: string;
  hasHydratedModel: boolean;
}

export interface UseServerConfigResult {
  availableModels: string[];
  selectedModel: string;
  fallbackModel: string | null;
  handleSelectModel: (model: string) => void;
}

interface ServerConfigResponse {
  models?: unknown;
  defaultModel?: unknown;
  fallbackModel?: unknown;
}

export function useServerConfig({
  initialModel,
  hasHydratedModel,
}: UseServerConfigOptions): UseServerConfigResult {
  const [availableModels, setAvailableModels] = useState<string[]>([
    ...AVAILABLE_MODELS,
  ]);
  const [selectedModel, setSelectedModel] = useState<string>(initialModel);
  const [fallbackModel, setFallbackModel] = useState<string | null>(
    FALLBACK_MODEL
  );

  const userSelectedModelRef = useRef(false);
  const hasHydratedModelRef = useRef(hasHydratedModel);

  const handleSelectModel = useCallback((model: string) => {
    userSelectedModelRef.current = true;
    setSelectedModel(model);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    fetch('/api/config', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerConfigResponse | null) => {
        if (!data) return;

        if (data.fallbackModel === null) {
          setFallbackModel(null);
        } else if (
          typeof data.fallbackModel === 'string' &&
          data.fallbackModel.length > 0
        ) {
          setFallbackModel(data.fallbackModel);
        }

        const models = Array.isArray(data.models)
          ? data.models.filter(
              (m): m is string => typeof m === 'string' && m.length > 0
            )
          : [];

        if (models.length > 0) {
          setAvailableModels(models);
          setSelectedModel((prev) => {
            if (
              (userSelectedModelRef.current || hasHydratedModelRef.current) &&
              models.includes(prev)
            ) {
              return prev;
            }
            if (
              typeof data.defaultModel === 'string' &&
              models.includes(data.defaultModel)
            ) {
              return data.defaultModel;
            }
            return models.includes(prev) ? prev : models[0];
          });
        }
      })
      .catch(() => {
        // Fall back silently to AVAILABLE_MODELS / DEFAULT_MODEL / FALLBACK_MODEL
      });

    return () => {
      controller.abort();
    };
  }, []);

  return {
    availableModels,
    selectedModel,
    fallbackModel,
    handleSelectModel,
  };
}
