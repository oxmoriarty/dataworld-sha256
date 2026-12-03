import { AllProvenancePanel } from './backup/AllProvenancePanel';
import { ExportPanel } from './backup/ExportPanel';
import { RestorePanel } from './backup/RestorePanel';

/** `/app/backup`: export a world as a backup file, restore one, and export all provenance records. */
export default function BackupView() {
  return (
    <section aria-labelledby="view-title" className="space-y-6">
      <h1 id="view-title" className="text-2xl font-semibold">
        Backup &amp; Data
      </h1>
      <section aria-labelledby="export-title" className="space-y-3">
        <h2 id="export-title" className="text-lg font-semibold">
          Export a world
        </h2>
        <ExportPanel />
      </section>
      <section aria-labelledby="restore-title" className="space-y-3">
        <h2 id="restore-title" className="text-lg font-semibold">
          Restore from a backup
        </h2>
        <RestorePanel />
      </section>
      <section aria-labelledby="all-prov-title" className="space-y-3">
        <h2 id="all-prov-title" className="text-lg font-semibold">
          Your provenance records
        </h2>
        <AllProvenancePanel />
      </section>
    </section>
  );
}
