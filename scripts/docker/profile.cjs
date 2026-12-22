// Adapt Moby's default x86-64 seccomp profile for Chromium's namespace sandbox.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const data = fs.readFileSync(0);
const digest = createHash('sha256').update(data).digest('hex');
if (digest !== '6416b47770785a41ac59073cdc77d9fe98517df2799dc83ef207e622de3053f6') {
  throw new Error('Unexpected Moby profile');
}
const profile = JSON.parse(data);
const USER = 0x10000000;
const PID = 0x20000000;
const NET = 0x40000000;
function allow(name, flags) {
  profile.syscalls.push({
    names: [name],
    action: 'SCMP_ACT_ALLOW',
    args: [{ index: 0, op: 'SCMP_CMP_MASKED_EQ', value: 0x7e020000, valueTwo: flags }],
  });
}
allow('clone', USER);
allow('clone', USER | PID | NET);
allow('unshare', USER);
// Chromium confines its zygote inside its own namespace. No host capabilities.
profile.syscalls.push({ names: ['chroot'], action: 'SCMP_ACT_ALLOW' });
process.stdout.write(JSON.stringify(profile));
