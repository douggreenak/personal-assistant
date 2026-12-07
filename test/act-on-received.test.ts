import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx } from './helpers.ts';
import { looksLikePlan } from '../src/pipeline.ts';
import { validateManifest, actOnReceivedConnectors, setConnectorActOnReceived } from '../src/connectors.ts';

const manifest = { id: 'drives', name: 'Drives', description: 'd', baseUrl: 'https://drives.example.com', auth: { type: 'none' },
  actions: [{ id: 'update_scheduled', name: 'Update', description: 'x', method: 'PATCH', path: '/api/scheduled', params: [{ name: 'scheduled', description: 'json', in: 'body', required: true }] }] };

test('plans are recognised, small talk is not', () => {
  assert.ok(looksLikePlan('We are having lunch at Food Factory at noon'));
  assert.ok(looksLikePlan('see you tomorrow'));
  assert.ok(!looksLikePlan('thanks!'));
});

test('actOnReceived survives validation and is owner-controlled', () => {
  assert.equal(validateManifest({ ...manifest, actOnReceived: true }).actOnReceived, true);
  assert.equal(validateManifest(manifest).actOnReceived, undefined);
  const { ctx } = makeCtx();
  ctx.db.prepare('INSERT INTO connectors (id, manifest, status, created_at) VALUES (?,?,?,?)').run('drives', JSON.stringify(validateManifest(manifest)), 'enabled', new Date().toISOString());
  assert.deepEqual(actOnReceivedConnectors(ctx), []);
  setConnectorActOnReceived(ctx, 'drives', true);
  assert.deepEqual(actOnReceivedConnectors(ctx), ['drives']);
  setConnectorActOnReceived(ctx, 'drives', false);
  assert.deepEqual(actOnReceivedConnectors(ctx), []);
});
