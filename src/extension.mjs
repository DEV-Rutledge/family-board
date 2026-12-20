// Builds the Claude Desktop extension (.mcpb) that Settings offers for download:
// a zip with a manifest and bridge.mjs. The key is NOT inside. Claude Desktop
// asks for it on install and keeps it in the computer's secure storage.
import fs from 'node:fs';
import zlib from 'node:zlib';

// A minimal zip writer: plain stored files, no compression.
function zip(files) {
  const parts = [], index = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const path = Buffer.from(name), data = Buffer.from(text);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); // version needed
    head.writeUInt16LE(33, 8); // date: 1980-01-01
    head.writeUInt32LE(zlib.crc32(data), 10);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(path.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, path, data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, tail, path);
    offset += 4 + 26 + path.length + data.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

export function buildExtension(boardUrl) {
  const manifest = {
    manifest_version: '0.3', name: 'family-board', display_name: 'Family Board', version: '1.0.0',
    description: 'Lets Claude see your Family Board and, if you allow it, add and finish tasks.',
    author: { name: 'Rutledge Logic', url: 'https://rutledgelogic.com' },
    homepage: 'https://github.com/DEV-Rutledge/family-board', license: 'MIT',
    server: {
      type: 'node', entry_point: 'server/bridge.mjs',
      mcp_config: {
        command: 'node', args: ['${__dirname}/server/bridge.mjs'],
        env: { FAMILY_BOARD_URL: '${user_config.url}', FAMILY_BOARD_KEY: '${user_config.key}' },
      },
    },
    tools_generated: true,
    user_config: {
      url: { type: 'string', title: 'Board address', description: 'Where your Family Board runs.', default: boardUrl, required: true },
      key: { type: 'string', title: 'Assistant key', description: 'Make one in Family Board under Settings, AI assistants.', sensitive: true, required: true },
    },
  };
  return zip({
    'manifest.json': JSON.stringify(manifest, null, 2),
    'server/bridge.mjs': fs.readFileSync(new URL('./bridge.mjs', import.meta.url), 'utf8'),
  });
}
