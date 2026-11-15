// Development tool, needs network, never run by the engine or by CI:
//   node scripts/gen-aws-managed.mjs          rewrite the generated block of aws-managed.ts
//   node scripts/gen-aws-managed.mjs --check  write nothing; exit 1 when the table differs from the AWS pages
//
// Reads the public AWS Managed Policy Reference pages and copies each policy document into
// packages/engine/src/parsers/iam/aws-managed.ts. Only the policies listed below are copied. After a run,
// compare the result with the AWS Documentation MCP server and update the verification date in the header
// comment of aws-managed.ts. Safety: read-only requests to docs.aws.amazon.com, no credentials.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const POLICIES = [
  'AdministratorAccess',
  'PowerUserAccess',
  'ReadOnlyAccess',
  'IAMFullAccess',
  'AmazonS3FullAccess',
  'AmazonS3ReadOnlyAccess',
  'AmazonDynamoDBFullAccess',
  'SecretsManagerReadWrite',
  'AWSLambda_FullAccess',
  'AmazonEC2FullAccess',
];

const FILE = fileURLToPath(new URL('../packages/engine/src/parsers/iam/aws-managed.ts', import.meta.url));
const BEGIN = '// BEGIN GENERATED (node scripts/gen-aws-managed.mjs) - do not edit by hand';
const END = '// END GENERATED';
const check = process.argv.includes('--check');

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (html) => decode(html.replace(/<[^>]+>/g, ''));

async function read(name) {
  const url = `https://docs.aws.amazon.com/aws-managed-policy/latest/reference/${name}.html`;
  const response = await fetch(url, { headers: { 'user-agent': 'hauntedcloud-gen-aws-managed' } });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const html = await response.text();
  const code = /<code class="json[^"]*">([\s\S]*?)<\/code>/.exec(html);
  if (!code) throw new Error(`${name}: no JSON policy document found on the page`);
  const document = JSON.parse(text(code[1]));
  const plain = text(html);
  const version = /Policy version:?\s*(v\d+)/.exec(plain)?.[1];
  const edited = /Edited time:?\s*([A-Za-z]+ \d{1,2}, \d{4}, \d{2}:\d{2} UTC)/.exec(plain)?.[1];
  const arn = /ARN:?\s*(arn:aws:iam::aws:policy\/[A-Za-z0-9_+=,.@\/-]+)/.exec(plain)?.[1];
  if (!version || !edited) throw new Error(`${name}: version or edited time not found on the page`);
  if (arn !== `arn:aws:iam::aws:policy/${name}`) throw new Error(`${name}: the page shows the ARN ${arn}`);
  if (!Array.isArray(document.Statement) || document.Statement.length === 0) throw new Error(`${name}: the document has no statements`);
  return { name, version, edited, document: JSON.stringify(document) };
}

const entries = [];
for (const name of [...POLICIES].sort()) entries.push(await read(name));

const lines = entries.map((e) => `  ${e.name}: { name: ${JSON.stringify(e.name)}, version: ${JSON.stringify(e.version)}, edited: ${JSON.stringify(e.edited)}, document: ${JSON.stringify(e.document)} },`);
const block = [BEGIN, 'export const AWS_MANAGED_POLICIES: Readonly<Record<string, AwsManagedPolicy>> = Object.freeze({', ...lines, '});', END].join('\n');

const source = readFileSync(FILE, 'utf8');
const start = source.indexOf(BEGIN);
const end = source.indexOf(END);
if (start < 0 || end < 0) throw new Error('markers not found in aws-managed.ts');
const next = source.slice(0, start) + block + source.slice(end + END.length);

for (const e of entries) {
  const doc = JSON.parse(e.document);
  const actions = doc.Statement.reduce((n, s) => n + [].concat(s.Action ?? s.NotAction ?? []).length, 0);
  console.log(`${e.name.padEnd(26)} ${e.version.padEnd(4)} edited ${e.edited}  statements ${doc.Statement.length}  actions ${actions}`);
}
if (check) {
  console.log(next === source ? 'aws-managed.ts matches the AWS pages.' : 'aws-managed.ts DIFFERS from the AWS pages.');
  process.exit(next === source ? 0 : 1);
}
writeFileSync(FILE, next);
console.log('aws-managed.ts updated; verify against the MCP server and update the date in the header comment.');
