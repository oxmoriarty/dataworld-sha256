import { useRef, useState } from 'react';
import type { World } from '../../../core/model/types';
import {
  loadSample,
  type SampleFetch,
  type SampleParse,
} from '../../../services/importer/loadSample';
import type { WorldRepository } from '../../../services/repositories';
import { buttonClass, secondaryButtonClass } from '../../public/FormField';
import { ExportCsvButton } from './ExportCsvButton';
import { Link } from '../../router/Link';

export interface SampleLoaderProps {
  repository: WorldRepository;
  parseFile: SampleParse;
  /** Test double for `fetch`. Production uses the real one. */
  fetchFile?: SampleFetch;
  newId?: () => string;
  onLoaded?: (world: World) => void;
}

const defaultNewId = (): string => crypto.randomUUID();

/** One-click load of the synthetic sample world through the regular importer path (R-2.7). */
export function SampleLoader({
  repository,
  parseFile,
  fetchFile,
  newId = defaultNewId,
  onLoaded,
}: SampleLoaderProps) {
  const busy = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<World | null>(null);

  const load = async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(null);
    try {
      const result = await loadSample({
        repository,
        parseFile,
        newId,
        ...(fetchFile ? { fetchFile } : {}),
      });
      if (result.ok) {
        setCreated(result.value);
        onLoaded?.(result.value);
      } else {
        setError(result.error);
      }
    } catch {
      setError('The sample world could not be loaded. It was not created. You can try again.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };

  return (
    <section aria-labelledby="sample-title" className="space-y-3">
      <h2 id="sample-title" className="text-lg font-semibold">
        Try the sample
      </h2>
      <p className="max-w-prose text-fg-muted">
        Load a small, synthetic smartphone supply chain. The data is fictional and not real
        operations. It goes through the same import checks as your own files.
      </p>
      <div role="alert">{error ? <p className="font-medium">{error}</p> : null}</div>
      {created ? (
        <div className="space-y-2">
          <p role="status">
            The sample world &ldquo;{created.name}&rdquo; was created with{' '}
            {String(created.entities.length)} entities and {String(created.relationships.length)}{' '}
            relationships. The world switcher shows where it is kept.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to="/app/explorer" className={buttonClass}>
              Open Explorer
            </Link>
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => {
                setCreated(null);
              }}
            >
              Load the sample again
            </button>
          </div>
          <ExportCsvButton world={created} />
        </div>
      ) : (
        <button
          type="button"
          className={buttonClass}
          disabled={loading}
          aria-busy={loading}
          onClick={() => void load()}
        >
          {loading
            ? 'Loading sample'
            : error
              ? 'Retry loading sample'
              : 'Load sample (synthetic data)'}
        </button>
      )}
    </section>
  );
}
