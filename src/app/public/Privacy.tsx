/**
 * Public privacy notice (R-19.5, design 12.7, P14.2). Static text from `privacyNotice.ts`. It
 * shows no application data and imports nothing from protected code, state or services.
 */
import { NOTICE_INTRO, NOTICE_SECTIONS } from './privacyNotice';

export default function PrivacyView() {
  return (
    <article aria-labelledby="view-title" className="max-w-prose space-y-6">
      <h1 id="view-title" className="text-2xl font-semibold">
        Privacy notice
      </h1>
      <p>{NOTICE_INTRO}</p>
      <nav aria-label="Sections of this notice">
        <ul className="list-disc space-y-1 pl-5">
          {NOTICE_SECTIONS.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`} className="font-medium text-accent underline">
                {section.heading}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {NOTICE_SECTIONS.map((section) => (
        <section key={section.id} aria-labelledby={section.id} className="space-y-2">
          <h2 id={section.id} className="text-lg font-semibold">
            {section.heading}
          </h2>
          {section.statements.map((statement) => (
            <p key={statement.id}>{statement.text}</p>
          ))}
        </section>
      ))}
    </article>
  );
}
