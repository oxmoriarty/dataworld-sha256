import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, useContext } from 'react';
import { Factory } from 'lucide-react';
import { TypeStylesContext } from './TypeStylesContext';

export type EntityNodeData = Node<
  { entityKey: string; entityType: string; typeLabel: string; name: string },
  'entity'
>;

const HANDLE_STYLE = { opacity: 0, pointerEvents: 'none' } as const;

function EntityNodeView({ data, selected }: NodeProps<EntityNodeData>) {
  const styles = useContext(TypeStylesContext);
  const style = styles.get(data.entityType);
  const Icon = style?.Icon ?? Factory;
  const ink = style?.color.ink ?? '#475569';
  return (
    <div
      className="flex h-full w-full items-center gap-2 overflow-hidden rounded-md px-2 text-fg"
      style={{
        background: style?.color.tint ?? '#f8fafc',
        border: `${selected ? '3px' : '2px'} solid ${ink}`,
      }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} style={HANDLE_STYLE} />
      <Icon aria-hidden="true" size={20} color={ink} className="shrink-0" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium leading-tight">{data.name}</span>
        <span className="block truncate text-xs leading-tight">{data.typeLabel}</span>
      </span>
      <Handle type="source" position={Position.Right} isConnectable={false} style={HANDLE_STYLE} />
    </div>
  );
}

export const EntityNode = memo(EntityNodeView);
