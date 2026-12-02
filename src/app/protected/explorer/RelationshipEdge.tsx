import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useViewportStore,
  type ViewportStore,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { memo } from 'react';
import { AFFECTED_EDGE_DASH, AFFECTED_EDGE_STROKE } from './scenarioStates';

export type RelationshipEdgeData = Edge<
  { relationshipKey: string; typeLabel: string; dimmed?: boolean; scenarioAffected?: boolean },
  'rel'
>;

/** Edge labels are hidden below this zoom level (design 8). */
export const LABEL_ZOOM_THRESHOLD = 0.6;

export const labelsVisibleAt = (zoom: number): boolean => zoom >= LABEL_ZOOM_THRESHOLD;

const showLabels = (s: ViewportStore): boolean => labelsVisibleAt(s.transform[2]);

function RelationshipEdgeView(props: EdgeProps<RelationshipEdgeData>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = props;
  const labelsVisible = useViewportStore(showLabels);
  const dimmed = props.data?.dimmed === true;
  const affected = props.data?.scenarioAffected === true;
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={props.markerEnd}
        style={{
          stroke: dimmed ? '#cbd5e1' : affected ? AFFECTED_EDGE_STROKE : '#475569',
          strokeWidth: affected && !dimmed ? 2.5 : props.selected || !dimmed ? 1.5 : 1,
          strokeDasharray: affected ? AFFECTED_EDGE_DASH : undefined,
        }}
      />
      {labelsVisible && !dimmed && props.data?.typeLabel ? (
        <EdgeLabelRenderer>
          <span
            className="pointer-events-none absolute rounded bg-surface px-1 text-xs text-fg-muted"
            style={{
              transform: `translate(-50%, -50%) translate(${String(labelX)}px, ${String(labelY)}px)`,
            }}
          >
            {props.data.typeLabel}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const RelationshipEdge = memo(RelationshipEdgeView);
