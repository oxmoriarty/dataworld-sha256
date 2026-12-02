// @vitest-environment jsdom
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ScenarioNodeState } from '../../../adapters/flow';
import { EntityNode, type EntityNodeData } from './EntityNode';

afterEach(cleanup);

function borderWidth(state: ScenarioNodeState, selected: boolean): number {
  const props = {
    id: 'a',
    selected,
    data: { entityKey: 'a', entityType: 't', typeLabel: 'T', name: 'A', scenarioState: state },
  } as unknown as NodeProps<EntityNodeData>;
  const { container, unmount } = render(
    <ReactFlowProvider>
      <EntityNode {...props} />
    </ReactFlowProvider>,
  );
  const el = container.querySelector<HTMLElement>('[data-scenario-state]');
  const width = parseInt(el?.style.border ?? '0', 10);
  unmount();
  return width;
}

describe('EntityNode selection cue under scenario styling', () => {
  it.each<ScenarioNodeState>(['baseline', 'disrupted', 'affected', 'retains'])(
    'draws a thicker border for a selected %s node',
    (state) => {
      expect(borderWidth(state, true)).toBeGreaterThan(borderWidth(state, false));
    },
  );
});
