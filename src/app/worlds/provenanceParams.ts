import { EVENT_TYPES, type EventType } from '../../core/events';
import { ENTITY_PARAM } from './entityParam';

/** Query parameter that opens the create form for one event type. */
export const NEW_PARAM = 'new';

/** The Provenance address that opens the create form, optionally with an entity key filled in. */
export function provenanceHref(type: EventType, entityKey?: string): string {
  const params = new URLSearchParams({ [NEW_PARAM]: type });
  if (entityKey !== undefined) params.set(ENTITY_PARAM, entityKey);
  return `/app/provenance?${params.toString()}`;
}

export interface ProvenanceRequest {
  readonly type: EventType | null;
  readonly entityKey: string | null;
}

/** Unknown types are ignored. The entity key is only a form prefill and is checked on submit. */
export function parseProvenanceSearch(search: string): ProvenanceRequest {
  const params = new URLSearchParams(search);
  const raw = params.get(NEW_PARAM);
  return {
    type: EVENT_TYPES.find((t) => t === raw) ?? null,
    entityKey: params.get(ENTITY_PARAM),
  };
}
