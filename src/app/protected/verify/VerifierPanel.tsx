/**
 * Standalone verifier (P12.3, R-10.1 AC6, R-10.3 AC5). Imports a verification bundle file and
 * checks it through the injected `verify` function, which reads only the public chain.
 *
 * This module and everything it imports must stay free of the cloud adapter and the Supabase
 * client (boundary rule `verifier-imports-cloud`): it can neither read nor write the original
 * owner's records, and it makes no Supabase data request.
 *
 * Shown results come only from `verify`. Bundle fields that a verifier cannot check, such as the
 * transaction hashes the file lists, are not displayed as facts (R-8.7 AC8).
 */
import { useRef, useState, type ChangeEvent } from 'react';
import {
  VERIFICATION_MEANING_TEXT,
  verifyResultLabel,
  type VerifyEventInput,
  type VerifyResult,
} from '../../../core/events';
import {
  MAX_BUNDLE_BYTES,
  parseVerificationBundle,
  type VerificationBundle,
} from '../../../core/verifier';
import { buttonClass } from '../../public/FormField';

const BASESCAN_ADDRESS = 'https://sepolia.basescan.org/address/';

export interface VerifierPanelProps {
  /** Null when the registry contract is not configured: the check is then unavailable. */
  readonly unavailableReason: string | null;
  readonly online: boolean;
  readonly verify: (input: VerifyEventInput) => Promise<VerifyResult>;
}

const ISSUE_TEXT: Readonly<Record<string, string>> = {
  too_large: 'The file is larger than 1 MB.',
  invalid_json: 'The file is not valid JSON.',
  forbidden_key: 'The file contains a field name that is not allowed.',
  too_deep: 'The file is nested too deeply.',
  unexpected_field: 'The file contains a field that a verification bundle does not have.',
  unsupported_format: 'This is not a Data World verification bundle.',
  unsupported_version: 'This bundle version is not supported.',
  missing: 'A required field is missing.',
  invalid: 'A field has an invalid value.',
  not_an_object: 'A field has the wrong type.',
  too_many: 'The list is too long.',
};

type Loaded =
  | { readonly status: 'empty' }
  | { readonly status: 'invalid'; readonly problems: readonly string[] }
  | { readonly status: 'ready'; readonly fileName: string; readonly bundle: VerificationBundle };

async function readText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(new Error('read failed'));
    };
    reader.readAsText(file);
  });
}

function formatTime(seconds: string): string {
  const ms = Number(seconds) * 1000;
  const date = new Date(ms);
  return Number.isFinite(ms) && !Number.isNaN(date.getTime())
    ? date.toISOString().replace('.000Z', 'Z')
    : 'unknown';
}

function toInput(bundle: VerificationBundle): VerifyEventInput {
  return {
    canonicalJson: bundle.canonicalJson,
    salt: bundle.salt,
    eventHash: bundle.eventHash,
    eventType: bundle.eventType,
    submitter: bundle.submitter,
    chainId: bundle.chainId,
    contract: bundle.contract,
  };
}

function ResultView({ result }: { result: VerifyResult }) {
  return (
    <section
      aria-labelledby="verify-result-title"
      className="space-y-3 rounded-md border border-border p-4"
    >
      <h2 id="verify-result-title" className="text-lg font-semibold">
        Result: {verifyResultLabel(result)}
      </h2>
      {result.result === 'match' ? (
        <p>
          This submitter anchored this hash at {formatTime(result.onchainTimestamp)} (block time,
          UTC). Checked against block {result.blockNumber}.
          {result.contractSource === 'override' ? ' A contract override was used.' : ''}
        </p>
      ) : (
        <p>{result.message}</p>
      )}
      {result.result === 'not_found' ? <p>Checked against block {result.blockNumber}.</p> : null}
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-fg-muted">Network</dt>
        <dd>Base Sepolia (chain id {result.chainId})</dd>
        <dt className="text-fg-muted">Registry contract</dt>
        <dd className="break-all">
          <a
            href={`${BASESCAN_ADDRESS}${result.contract}`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            {result.contract}
          </a>
        </dd>
        <dt className="text-fg-muted">Submitter</dt>
        <dd className="break-all">{result.submitter}</dd>
        <dt className="text-fg-muted">Event hash</dt>
        <dd className="break-all">{result.eventHash}</dd>
      </dl>
      <p className="max-w-prose text-sm text-fg-muted">{VERIFICATION_MEANING_TEXT}</p>
    </section>
  );
}

export function VerifierPanel({ unavailableReason, online, verify }: VerifierPanelProps) {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'empty' });
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // Each file and each check gets a number, so a late answer for an older one is dropped.
  const run = useRef(0);

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    run.current += 1;
    const mine = run.current;
    setResult(null);
    setFailed(false);
    setPending(false);
    if (!file) {
      setLoaded({ status: 'empty' });
      return;
    }
    if (file.size > MAX_BUNDLE_BYTES) {
      setLoaded({ status: 'invalid', problems: [ISSUE_TEXT.too_large ?? ''] });
      return;
    }
    let text: string;
    try {
      text = await readText(file);
    } catch {
      if (mine === run.current) {
        setLoaded({ status: 'invalid', problems: ['The file could not be read.'] });
      }
      return;
    }
    if (mine !== run.current) return;
    const parsed = parseVerificationBundle(text);
    if (!parsed.ok) {
      const problems = [
        ...new Set(parsed.error.issues.map((i) => ISSUE_TEXT[i.issue] ?? ISSUE_TEXT.invalid ?? '')),
      ];
      setLoaded({ status: 'invalid', problems });
      return;
    }
    setLoaded({ status: 'ready', fileName: file.name, bundle: parsed.value });
  };

  const onVerify = async () => {
    if (loaded.status !== 'ready' || pending) return;
    run.current += 1;
    const mine = run.current;
    setPending(true);
    setResult(null);
    setFailed(false);
    try {
      const next = await verify(toInput(loaded.bundle));
      if (mine === run.current) setResult(next);
    } catch {
      // `verify` reports expected failures as results. Anything thrown is unexpected; the
      // user sees a fixed message and no error text.
      if (mine === run.current) setFailed(true);
    } finally {
      if (mine === run.current) setPending(false);
    }
  };

  const blocked =
    unavailableReason ??
    (online ? null : 'You are offline. On-chain verification needs a connection.');

  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Verify
      </h1>
      <p className="max-w-prose text-fg-muted">
        Import a verification bundle to check that its event record was anchored on Base Sepolia.
        The check reads only the public blockchain. It does not need the owner&apos;s records or a
        wallet, and it sends nothing to Data World&apos;s database.
      </p>

      <div className="space-y-2">
        <label htmlFor="bundle-file" className="block font-medium">
          Verification bundle file
        </label>
        <input
          id="bundle-file"
          type="file"
          accept="application/json,.json"
          onChange={(e) => void onFile(e)}
          className="block"
        />
        <p className="text-sm text-fg-muted">A .json file of at most 1 MB.</p>
      </div>

      {loaded.status === 'invalid' ? (
        <div role="alert" className="rounded-md border-2 border-fg p-3">
          <p className="font-medium">This file cannot be used as a verification bundle.</p>
          <ul className="list-disc pl-5">
            {loaded.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {loaded.status === 'ready' ? (
        <section
          aria-labelledby="bundle-title"
          className="space-y-3 rounded-md border border-border p-4"
        >
          <h2 id="bundle-title" className="text-lg font-semibold">
            Bundle loaded
          </h2>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
            <dt className="text-fg-muted">File</dt>
            <dd className="break-all">{loaded.fileName}</dd>
            <dt className="text-fg-muted">Event type</dt>
            <dd>{loaded.bundle.eventType}</dd>
            <dt className="text-fg-muted">Event hash</dt>
            <dd className="break-all">{loaded.bundle.eventHash}</dd>
            <dt className="text-fg-muted">Submitter</dt>
            <dd className="break-all">{loaded.bundle.submitter}</dd>
            <dt className="text-fg-muted">Claimed network</dt>
            <dd>chain id {loaded.bundle.chainId}</dd>
            <dt className="text-fg-muted">Claimed contract</dt>
            <dd className="break-all">{loaded.bundle.contract}</dd>
          </dl>
          <p className="text-sm text-fg-muted">
            These values come from the file and are checked below, not trusted.
          </p>
          <button
            type="button"
            className={buttonClass}
            disabled={blocked !== null || pending}
            aria-describedby={blocked ? 'verify-blocked-reason' : undefined}
            onClick={() => void onVerify()}
          >
            {pending ? 'Checking…' : 'Check on Base Sepolia'}
          </button>
          {blocked ? (
            <p id="verify-blocked-reason" role="note" className="text-sm">
              {blocked}
            </p>
          ) : null}
        </section>
      ) : null}

      {pending ? <p role="status">Reading the blockchain…</p> : null}
      {failed ? (
        <p role="alert" className="rounded-md border-2 border-fg p-3">
          The check could not be completed. Try again in a moment.
        </p>
      ) : null}
      {result ? <ResultView result={result} /> : null}
    </section>
  );
}
