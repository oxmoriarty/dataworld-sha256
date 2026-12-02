import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, useContext } from 'react';
import { Factory } from 'lucide-react';
import type { ScenarioNodeState } from '../../../adapters/flow';
import { SCENARIO_STATE_STYLES } from './scenarioStates';
import { TypeStylesContext } from './TypeStylesContext';

export type EntityNodeData = Node<
  {
    entityKey: string;
    entityType: string;
    typeLabel: string;
    name: string;
    dimmed?: boolean;
    scenarioState?: ScenarioNodeState;
  },
  'entity'
>;

const HANDLE_STYLE = { opacity: 0, pointerEvents: 'none' } as const;

function EntityNodeView({ data, selected }: NodeProps<EntityNodeData>) {
  const styles = useContext(TypeStylesContext);
  const style = styles.get(data.entityType);
  const Icon = style?.Icon ?? Factory;
  const ink = style?.color.ink ?? '#475569';
  // Dimming keeps the label colour (text-fg) and only mutes tint, border and icon, so text stays readable.
  const dimmed = data.dimmed === true;
  // Scenario states other than baseline replace the type colours; the type icon stays.
  const scenario =
    data.scenarioState && data.scenarioState !== 'baseline'
      ? SCENARIO_STATE_STYLES[data.scenarioState]
      : null;
  const ScenarioIcon = scenario?.Icon;
  return (
    <div
      className="flex h-full w-full items-center gap-2 overflow-hidden rounded-md px-2 text-fg"
      data-scenario-state={data.scenarioState}
      style={{
        background: dimmed ? '#f8fafc' : (scenario?.tint ?? style?.color.tint ?? '#f8fafc'),
        border: scenario
          ? `${selected ? '5px' : '3px'} ${scenario.borderStyle} ${dimmed ? '#cbd5e1' : scenario.ink}`
          : `${selected ? '3px' : '2px'} solid ${dimmed ? '#cbd5e1' : ink}`,
      }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} style={HANDLE_STYLE} />
      <Icon aria-hidden="true" size={20} color={dimmed ? '#94a3b8' : ink} className="shrink-0" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium leading-tight">{data.name}</span>
        <span className="block truncate text-xs leading-tight">{data.typeLabel}</span>
        {scenario && ScenarioIcon ? (
          <span
            className="flex items-center gap-1 truncate text-[11px] font-medium leading-tight"
            style={{ color: scenario.ink }}
            title={scenario.description}
          >
            <ScenarioIcon aria-hidden="true" size={12} className="shrink-0" />
            <span className="truncate">{scenario.label}</span>
          </span>
        ) : null}
      </span>
      <Handle type="source" position={Position.Right} isConnectable={false} style={HANDLE_STYLE} />
    </div>
  );
}

export const EntityNode = memo(EntityNodeView);
