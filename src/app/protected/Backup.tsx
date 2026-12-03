import { AllProvenancePanel } from './backup/AllProvenancePanel';
import { ExportPanel } from './backup/ExportPanel';

/** `/app/backup`: export a world as a backup file, and export all provenance records. */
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
      <section aria-labelledby="all-prov-title" className="space-y-3">
        <h2 id="all-prov-title" className="text-lg font-semibold">
          Your provenance records
        </h2>
        <AllProvenancePanel />
      </section>
    </section>
  );
}
