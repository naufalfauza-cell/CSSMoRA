const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { participantIds } = require('../dist/workflow-domain.js');

test('laporan tim menghitung ketua sekali dan mewajibkan peserta kedua', () => {
  assert.throws(() => participantIds('tim', 'ketua', ['ketua']), /minimal dua/);
  assert.deepEqual(participantIds('tim', 'ketua', ['anggota']), ['ketua', 'anggota']);
});

test('form dan panel pengurus menampilkan penyelenggara dengan benar', () => {
  const html = readFileSync(require.resolve('../dist/prestasi.html'), 'utf8');
  const browser = readFileSync(require.resolve('../dist/workflows.js'), 'utf8');
  assert.match(html, /name="organizer"[^>]*required/);
  assert.match(html, /foto saat menerima piala atau sertifikat penghargaan/);
  assert.match(browser, /const payload=\{id,organizer,/);
  assert.match(browser, /escape\(row\.organizer\)/);
});

test('migrasi menyimpan penyelenggara melalui RPC khusus service role', () => {
  const migration = readFileSync(require.resolve('../supabase/migrations/20261210023000_achievement_record_organizer.sql'), 'utf8');
  assert.match(migration, /set organizer = btrim\(p_organizer\)/);
  assert.match(migration, /from public, anon, authenticated;[\s\S]+to service_role;/);
});

test('endpoint menolak laporan tidak lengkap sebelum unggah dan mengirim penyelenggara ke RPC', async () => {
  const endpoint = readFileSync(require.resolve('../supabase/functions/submit-achievement-record/index.ts'), 'utf8');
  const code = stripTypeScriptTypes(endpoint).replace(/^import .+;$/m, '');
  const submissions = [];
  const uploads = [];
  let handleRequest;
  runInNewContext(code, {
    File, Request, Response, URL, TextEncoder, TextDecoder, crypto, console,
    Deno: {
      env: { get: key => ({ SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'test-key' })[key] },
      serve: handler => { handleRequest = handler; },
    },
    createStorageProvider: () => ({
      upload: async (bucket, path) => {
        uploads.push({ bucket, path });
        return { ok: true };
      },
    }),
    fetch: async (url, options) => {
      if (url.endsWith('/consume_cssmora_achievement_record_ip_limit')) return Response.json(true);
      assert.ok(url.endsWith('/submit_cssmora_achievement_record'));
      submissions.push(JSON.parse(options.body));
      return Response.json({ status: 'pending' });
    },
  });

  const id = 'cefe4965-ec27-47c1-baab-a5e43cf5b8c8';
  const members = ['8ed8966e-f6a3-4cad-84e8-e8ca7471fb12', '04810623-eb05-412c-8759-09f54dc259fe'];
  function submit(fields, file = new File(['%PDF-1.4'], 'sertifikat.pdf', { type: 'application/pdf' })) {
    const form = new FormData();
    form.append('payload', JSON.stringify({
      id,
      competition_name: 'Lomba Esai',
      competition_level: 'nasional',
      award_title: 'Juara 1',
      event_date: '2026-11-01',
      participation_type: 'tim',
      member_ids: members,
      ...fields,
    }));
    form.append('certificate', file);
    return handleRequest(new Request('https://example.test', {
      method: 'POST', headers: { 'x-forwarded-for': '192.0.2.10' }, body: form,
    }));
  }

  assert.equal((await submit({ organizer: '   ' })).status, 400);
  assert.equal((await submit({ organizer: 'UNAIR', member_ids: [members[0]] })).status, 400);
  assert.equal((await submit({ organizer: 'UNAIR', participation_type: 'individu' })).status, 400);
  assert.equal(uploads.length, 0);
  assert.equal(submissions.length, 0);

  assert.equal((await submit({ organizer: '  Universitas Airlangga  ' })).status, 201);
  assert.equal(submissions[0].p_organizer, 'Universitas Airlangga');
  assert.deepEqual(submissions[0].p_member_ids, members);
  assert.deepEqual(uploads[0], {
    bucket: 'cssmora-achievement-certificates', path: `records/${id}/certificate.pdf`,
  });

  const photo = new File([Uint8Array.of(0xff, 0xd8, 0xff)], 'piala.jpg', { type: 'image/jpeg' });
  assert.equal((await submit({
    organizer: 'UNAIR', participation_type: 'individu', member_ids: [members[0]],
  }, photo)).status, 201);
  assert.equal(uploads[1].path, `records/${id}/certificate.jpg`);

  assert.equal((await submit({})).status, 201);
  assert.equal(Object.hasOwn(submissions[2], 'p_organizer'), false);
});
