import { parseArgs } from 'node:util';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { archiveLegacyQuoteSnapshots } from '../functions/lib/legacy-quote-archive.js';

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    apply: { type: 'boolean', default: false },
  },
});
if (!values.project || !/^[a-z][a-z0-9-]{4,29}$/.test(values.project)) {
  throw new Error('Use --project with the target Firebase project ID.');
}
if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PROJECT_ID !== values.project) {
  throw new Error('The selected project does not match FIREBASE_PROJECT_ID.');
}
process.env.FIREBASE_PROJECT_ID = values.project;
const { adminDb } = await import('../api/_firebase-admin.js');
const result = await archiveLegacyQuoteSnapshots(adminDb, { FieldPath, FieldValue, apply: values.apply });
console.log(JSON.stringify({ project: values.project, applied: values.apply, ...result }));
