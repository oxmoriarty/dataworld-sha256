import { AlertTriangle, XCircle } from 'lucide-react';
import { sortIssues, type Issue } from '../../../core/ingest';

/** Rendering cap so a file with thousands of issues cannot freeze the page. */
export const ISSUE_DISPLAY_LIMIT = 200;

const TABLE_LABEL = {
  entities: 'Entities',
  relationships: 'Relationships',
  edges: 'Edges',
} as const;

/**
 * Issue table. Severity is shown as an icon and a word, never by colour alone. Messages are the
 * fixed texts of the validation engine. Values from the file (column names) are rendered as text.
 */
export function IssueTable({ issues }: { issues: readonly Issue[] }) {
  if (issues.length === 0) {
    return <p>No issues found.</p>;
  }
  const sorted = sortIssues(issues);
  const shown = sorted.slice(0, ISSUE_DISPLAY_LIMIT);
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="pb-2 text-left font-medium">Issues ({String(issues.length)})</caption>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="px-2 py-1">
                Severity
              </th>
              <th scope="col" className="px-2 py-1">
                File
              </th>
              <th scope="col" className="px-2 py-1">
                CSV row
              </th>
              <th scope="col" className="px-2 py-1">
                Column
              </th>
              <th scope="col" className="px-2 py-1">
                Message
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((issue, i) => (
              <tr key={i} className="border-b border-border align-top">
                <td className="px-2 py-1 font-medium">
                  <span className="inline-flex items-center gap-1">
                    {issue.severity === 'error' ? (
                      <XCircle aria-hidden="true" size={16} />
                    ) : (
                      <AlertTriangle aria-hidden="true" size={16} />
                    )}
                    {issue.severity === 'error' ? 'Error' : 'Warning'}
                  </span>
                </td>
                <td className="px-2 py-1">{TABLE_LABEL[issue.table]}</td>
                <td className="px-2 py-1">{issue.row === 0 ? 'Mapping' : String(issue.row)}</td>
                <td className="px-2 py-1">{issue.column === '' ? 'Whole row' : issue.column}</td>
                <td className="px-2 py-1">{issue.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {issues.length > shown.length ? (
        <p className="text-sm text-fg-muted">
          Showing the first {String(shown.length)} of {String(issues.length)} issues.
        </p>
      ) : null}
    </div>
  );
}
