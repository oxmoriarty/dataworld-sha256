import { Ban, CircleCheck, GitBranch, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ScenarioNodeState } from '../../../adapters/flow';

/**
 * The four scenario states (R-4.8 AC1). Each differs in colour, border style, icon and a text
 * label, so no state depends on colour alone. Inks are at least 4.5:1 on their tints.
 */
export interface ScenarioStateStyle {
  readonly label: string;
  readonly description: string;
  readonly Icon: LucideIcon;
  readonly ink: string;
  readonly tint: string;
  readonly borderStyle: 'solid' | 'dashed' | 'dotted' | 'double';
}

export const SCENARIO_STATE_STYLES: Readonly<Record<ScenarioNodeState, ScenarioStateStyle>> = {
  baseline: {
    label: 'Not affected',
    description: 'Not reachable downstream from a disrupted entity.',
    Icon: CircleCheck,
    ink: '#475569',
    tint: '#f8fafc',
    borderStyle: 'solid',
  },
  disrupted: {
    label: 'Disrupted',
    description: 'Selected as disrupted; its outgoing relationships are treated as unavailable.',
    Icon: Ban,
    ink: '#b91c1c',
    tint: '#fef2f2',
    borderStyle: 'double',
  },
  affected: {
    label: 'Affected',
    description: 'Reachable downstream from a disrupted entity; no source path is kept.',
    Icon: TriangleAlert,
    ink: '#92400e',
    tint: '#fffbeb',
    borderStyle: 'dashed',
  },
  retains: {
    label: 'Source path retained',
    description: 'Affected, and still has a path from a source entity.',
    Icon: GitBranch,
    ink: '#166534',
    tint: '#f0fdf4',
    borderStyle: 'dotted',
  },
};

/** Affected relationship: dashed line and a darker, thicker stroke than baseline. */
export const AFFECTED_EDGE_STROKE = '#b91c1c';
export const AFFECTED_EDGE_DASH = '6 4';
