import { exportWorldCsv } from '../../../core/export';
import type { World } from '../../../core/model/types';
import { secondaryButtonClass } from '../../public/FormField';
import { downloadTextFile } from '../../worlds/downloadFile';

/** File-name stem: ASCII letters and digits, other runs become one hyphen. */
function stem(name: string): string {
  const slug = name
    .replace(/[^A-Za-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 60);
  return slug === '' ? 'world' : slug;
}

export interface ExportCsvButtonProps {
  world: World;
  /** Test seam. Defaults to a browser download. */
  download?: (filename: string, text: string) => void;
}

/** Downloads the world as the same two CSV files the importer reads. A CSV export, not a backup. */
export function ExportCsvButton({ world, download = downloadTextFile }: ExportCsvButtonProps) {
  const run = () => {
    const { entitiesCsv, relationshipsCsv } = exportWorldCsv(world);
    const base = stem(world.name);
    download(`${base}-entities.csv`, entitiesCsv);
    download(`${base}-relationships.csv`, relationshipsCsv);
  };
  return (
    <div className="space-y-1">
      <button type="button" className={secondaryButtonClass} onClick={run}>
        Export CSV
      </button>
      <p className="text-sm text-fg-muted">
        Downloads two files, entities and relationships. This is a CSV export, not a backup. Cells
        that start with = + - @ get a leading quote, which importing removes again.
      </p>
    </div>
  );
}
