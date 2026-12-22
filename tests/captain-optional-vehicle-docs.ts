// Captain registration must succeed without the vehicle model/year, plate
// number, driving licence number, vehicle registration number and insurance
// number — and without their photos (many local tuk-tuks, motorcycles and
// tricycles are unlicensed). Providing them must still store them.
// Run: npx tsx tests/captain-optional-vehicle-docs.ts
import assert from 'node:assert';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const dbPath = path.join(os.tmpdir(), `otlobha-captain-optional-docs-${Date.now()}.db`);
const OPTIONAL_DOC_TYPES = ['vehicle_plate', 'vehicle_license', 'driving_license', 'insurance_doc'];

async function waitForServer(child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early with code ${child.exitCode}`);
    try {
      const res = await fetch(`${BASE}/api/health/live`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not start in time');
}

async function register(body: Record<string, unknown>) {
  const res = await fetch(`${BASE}/api/mobile/captain/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, json };
}

const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(PORT),
    OTLOBHA_DB_PATH: dbPath,
    DISABLE_VITE: '1',
    NODE_ENV: 'test',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let serverLog = '';
child.stdout?.on('data', (d) => (serverLog += d));
child.stderr?.on('data', (d) => (serverLog += d));

try {
  await waitForServer(child);

  // 1) No model, plate, licence, registration or insurance — and no photos of them.
  const bare = await register({
    username: 'bare_tuktuk',
    password: 'test1234',
    full_name: 'كابتن بدون ترخيص',
    phone: '01000001111',
    national_id: '29901011234567',
    zone_name: 'وسط مدينة المنزلة',
    vehicle_type: 'tuktuk',
    doc_images: {
      vehicle_front: 'data:image/jpeg;base64,/9j/front',
      vehicle_back: 'data:image/jpeg;base64,/9j/back',
      national_id_front: 'data:image/jpeg;base64,/9j/nid',
      selfie: 'data:image/jpeg;base64,/9j/selfie',
    },
  });
  assert.equal(bare.status, 201, `bare registration failed: ${JSON.stringify(bare.json)}\n${serverLog.slice(-2000)}`);
  const bareCap = bare.json.captain;
  assert.equal(bareCap.vehicle_model, '');
  assert.equal(bareCap.plate_number, '');
  assert.equal(bareCap.license_number, '');
  assert.equal(bareCap.registration_number, '');
  assert.equal(bareCap.insurance_number, '');
  const bareDocTypes = (bareCap.documents as Array<Record<string, unknown>>).map((d) => d.doc_type);
  for (const dt of OPTIONAL_DOC_TYPES) {
    assert.ok(!bareDocTypes.includes(dt), `optional doc ${dt} must not be created when no photo was uploaded`);
  }

  // 2) Empty strings (what a form sends when left blank) are equally fine.
  const blank = await register({
    username: 'blank_moto',
    password: 'test1234',
    full_name: 'كابتن خانات فاضية',
    phone: '01000002222',
    national_id: '29901011234568',
    vehicle_type: 'moto',
    vehicle_model: '',
    plate_number: '',
    license_number: '',
    registration_number: '',
    insurance_number: '',
    doc_images: {},
  });
  assert.equal(blank.status, 201, `blank-fields registration failed: ${JSON.stringify(blank.json)}`);

  // 3) Providing the fields and photos still stores them.
  const full = await register({
    username: 'full_moto',
    password: 'test1234',
    full_name: 'كابتن مرخص',
    phone: '01000003333',
    national_id: '29901011234569',
    vehicle_type: 'moto',
    vehicle_model: 'هوجن 5 2024',
    plate_number: 'د ق هـ 4512',
    license_number: 'LIC-1',
    registration_number: 'REG-1',
    insurance_number: 'INS-1',
    doc_images: {
      vehicle_plate: 'data:image/jpeg;base64,/9j/plate',
      vehicle_license: 'data:image/jpeg;base64,/9j/reg',
      driving_license: 'data:image/jpeg;base64,/9j/lic',
      insurance_doc: 'data:image/jpeg;base64,/9j/ins',
    },
  });
  assert.equal(full.status, 201, `full registration failed: ${JSON.stringify(full.json)}`);
  const fullCap = full.json.captain;
  assert.equal(fullCap.vehicle_model, 'هوجن 5 2024');
  assert.equal(fullCap.plate_number, 'د ق هـ 4512');
  assert.equal(fullCap.license_number, 'LIC-1');
  assert.equal(fullCap.registration_number, 'REG-1');
  assert.equal(fullCap.insurance_number, 'INS-1');
  const fullDocTypes = (fullCap.documents as Array<Record<string, unknown>>).map((d) => d.doc_type);
  for (const dt of OPTIONAL_DOC_TYPES) {
    assert.ok(fullDocTypes.includes(dt), `uploaded doc ${dt} must be stored`);
  }

  console.log('captain-optional-vehicle-docs: OK');
} finally {
  // Kill the whole process group: npx wraps the actual server process.
  try {
    if (child.pid) process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(dbPath + suffix);
    } catch {
      // already gone
    }
  }
}
