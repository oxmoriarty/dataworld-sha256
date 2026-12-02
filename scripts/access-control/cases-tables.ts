/**
 * Cases generated for every table: key-only denial, cross-user isolation, forged `user_id`,
 * and the "no update / no delete" immutability rules (R-19.1 AC1 and AC2, R-13.4 AC2 and AC3,
 * R-14.3). The table list is in tables.ts.
 */
import { check, noRows, ok, rejected, rows } from './assert.ts';
import { TABLES, type Gen, type TableSpec } from './tables.ts';
import type { AccessCase, CaseContext, Client, Seed } from './types.ts';

function gen(ctx: CaseContext): Gen {
  return { uuid: ctx.uuid, hex: ctx.hex };
}

function anonCase(spec: TableSpec): AccessCase {
  const t = spec.table;
  return {
    id: `anon.${t}.denied`,
    area: t,
    description: `Publishable key only: select returns nothing, and insert, update and delete on ${t} are all denied${spec.owned ? '' : ' (update and delete target a random id, so no real notice can change)'}`,
    requirements: ['R-19.1 AC1', 'R-19.1 AC2', 'R-13.2 AC7'],
    run: async (ctx) => {
      // app_notices is shared and not owned by the harness: match one random id, never a real row.
      const key = spec.owned ? spec.keyOf(ctx.a.seed) : { id: ctx.uuid() };
      await noRows(ctx.anon.from(t).select('*'), `anon select ${t}`);
      await rejected(
        ctx.anon.from(t).insert(spec.newRow(ctx.a.id, ctx.a.seed, gen(ctx))),
        `anon insert ${t}`,
      );
      await noRows(ctx.anon.from(t).update(spec.patch).match(key).select(), `anon update ${t}`);
      await noRows(ctx.anon.from(t).delete().match(key).select(), `anon delete ${t}`);
    },
  };
}

function crossCase(spec: TableSpec): AccessCase {
  const t = spec.table;
  if (!spec.owned) {
    return {
      id: `cross.${t}.read_only`,
      area: t,
      description: `Signed-in user cannot insert, update or delete ${t} (read-only, no owner column). Update and delete target a random id, so no real notice can change`,
      requirements: ['R-19.1 AC2', 'R-13.4 AC4'],
      run: async (ctx) => {
        const b = ctx.b.client.from(t);
        await rejected(b.insert(spec.newRow(ctx.b.id, ctx.b.seed, gen(ctx))), `insert ${t}`);
        await noRows(
          ctx.b.client.from(t).update(spec.patch).eq('id', ctx.uuid()).select(),
          `update ${t}`,
        );
        await noRows(ctx.b.client.from(t).delete().eq('id', ctx.uuid()).select(), `delete ${t}`);
      },
    };
  }
  return {
    id: `cross.${t}.isolation`,
    area: t,
    description: `User B cannot read, update or delete user A's ${t} rows, and A's row is unchanged`,
    requirements: ['R-19.1 AC1', 'R-19.1 AC2', 'R-13.4 AC2'],
    run: async (ctx) => {
      const key = spec.keyOf(ctx.a.seed);
      const b = ctx.b.client;
      check(
        (await rows(b.from(t).select('*').match(key), `B select ${t}`)).length === 0,
        `B read A's ${t} row`,
      );
      const all = await rows(b.from(t).select('*'), `B select all ${t}`);
      check(
        all.every((r) => r.user_id === ctx.b.id),
        `B's ${t} listing contains a row owned by someone else`,
      );
      await noRows(
        b
          .from(t)
          .update(spec.granted ?? spec.patch)
          .match(key)
          .select(),
        `B update ${t}`,
      );
      await noRows(b.from(t).delete().match(key).select(), `B delete ${t}`);
      const mine = await rows(ctx.a.client.from(t).select('*').match(key), `A select ${t}`);
      check(mine.length === 1, `A's ${t} row is missing after B's attempts`);
    },
  };
}

/**
 * Positive control: inserts a valid row for `spec` as its legitimate owner, so the rejections that
 * follow cannot come from a malformed payload. Parents live in a throwaway world, which is deleted
 * afterwards (children cascade) even when an insert fails.
 */
export async function positiveControl(
  client: Client,
  userId: string,
  seed: Seed,
  spec: TableSpec,
  g: Gen,
): Promise<void> {
  const t = spec.table;
  const scratch = g.uuid();
  await ok(
    client.from('worlds').insert({
      id: scratch,
      name: 'ac scratch',
      source_label: 'ac',
      is_synthetic: true,
    }),
    'create scratch world',
  );
  try {
    const own = { ...seed, openWorldId: scratch };
    for (const p of spec.prerequisites?.(userId, own) ?? []) {
      await ok(client.from(p.table).insert(p.row), `control prerequisite: insert ${p.table}`);
    }
    await ok(client.from(t).insert(spec.newRow(userId, own, g)), `control: B insert ${t} as B`);
  } finally {
    await ok(client.from('worlds').delete().eq('id', scratch), 'delete scratch world');
  }
}

function forgeCases(spec: TableSpec): AccessCase[] {
  const t = spec.table;
  if (!spec.owned) return [];
  return [
    {
      id: `forge.${t}.insert_user_id`,
      area: t,
      description: `Control: B inserts a valid ${t} row as itself. Then B cannot insert with A's user_id, or attach a row to A's parents as B (composite foreign key or policy)`,
      requirements: ['R-19.1 AC2', 'R-13.4 AC3'],
      run: async (ctx) => {
        const b = ctx.b.client;
        const g = gen(ctx);
        await positiveControl(b, ctx.b.id, ctx.b.seed, spec, g);
        await rejected(
          b.from(t).insert(spec.newRow(ctx.a.id, ctx.a.seed, g)),
          `B insert ${t} as A`,
        );
        // B's own id, A's parents: the composite foreign key or a guard must refuse it.
        if (t !== 'worlds') {
          await rejected(
            b.from(t).insert(spec.newRow(ctx.b.id, ctx.a.seed, g)),
            `B insert ${t} under A's parents`,
          );
        }
        // user_id omitted: the default is B, so the same parent rule applies.
        const withoutOwner = Object.fromEntries(
          Object.entries(spec.newRow(ctx.a.id, ctx.a.seed, g)).filter(([k]) => k !== 'user_id'),
        );
        if (t !== 'worlds') {
          await rejected(
            b.from(t).insert(withoutOwner),
            `B insert ${t} without user_id under A's parents`,
          );
        }
        const found = await rows(
          ctx.a.client.from(t).select('*').eq('user_id', ctx.b.id),
          `A looks for rows owned by B in ${t}`,
        );
        check(found.length === 0, `A can see a ${t} row owned by B`);
      },
    },
    {
      id: `forge.${t}.update_user_id`,
      area: t,
      description: `The owner cannot change user_id on ${t}. This is refused by the missing column grant (42501) before any trigger runs; block_user_id_change is verified only by catalog_checks.sql query 10`,
      requirements: ['R-19.1 AC2', 'R-14.3'],
      run: async (ctx) => {
        const key = spec.keyOf(ctx.b.seed);
        await rejected(
          ctx.b.client.from(t).update({ user_id: ctx.a.id }).match(key).select(),
          `B moves ${t} row to A`,
        );
        const mine = await rows(ctx.b.client.from(t).select('user_id').match(key), `B select ${t}`);
        check(mine[0]?.user_id === ctx.b.id, `${t}.user_id changed`);
      },
    },
  ];
}

function immutableCases(spec: TableSpec): AccessCase[] {
  const t = spec.table;
  if (!spec.owned) return [];
  const out: AccessCase[] = [];
  if (!spec.canUpdate) {
    out.push({
      id: `immutable.${t}.no_update`,
      area: t,
      description: `${t} rows cannot be updated by their owner (no UPDATE privilege)`,
      requirements: ['R-19.1 AC2', 'R-14.3'],
      run: async (ctx) => {
        const key = spec.keyOf(ctx.a.seed);
        await rejected(
          ctx.a.client.from(t).update(spec.patch).match(key).select(),
          `A update ${t}`,
        );
      },
    });
  } else {
    out.push({
      id: `immutable.${t}.ungranted_columns`,
      area: t,
      description: `${t}: the owner cannot update a column outside the column grant`,
      requirements: ['R-19.1 AC2', 'R-14.3'],
      run: async (ctx) => {
        const key = spec.keyOf(ctx.a.seed);
        await rejected(
          ctx.a.client.from(t).update(spec.patch).match(key).select(),
          `A update ${t}`,
        );
      },
    });
  }
  if (!spec.canDelete) {
    out.push({
      id: `immutable.${t}.no_delete`,
      area: t,
      description: `${t} rows cannot be deleted directly by their owner (no DELETE privilege)`,
      requirements: ['R-19.1 AC2', 'R-14.3'],
      run: async (ctx) => {
        const key = spec.keyOf(ctx.a.seed);
        await rejected(ctx.a.client.from(t).delete().match(key).select(), `A delete ${t}`);
        const still = await rows(ctx.a.client.from(t).select('*').match(key), `A select ${t}`);
        check(still.length === 1, `${t} row disappeared`);
      },
    });
  }
  return out;
}

export function tableCases(): AccessCase[] {
  const out: AccessCase[] = [];
  for (const spec of TABLES) {
    out.push(anonCase(spec), crossCase(spec), ...forgeCases(spec), ...immutableCases(spec));
  }
  return out;
}
