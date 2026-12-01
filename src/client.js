import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ClasseViva as Base } from '@open-viva/js-sdk';

// env vars work in lower or upper case
const env = (k) => process.env[k] ?? process.env[k.toUpperCase()] ?? '';

// library client wired to env vars, plus saving files to disk
export class ClasseViva extends Base {
  constructor() {
    super({
      username: env('classeviva_user'),
      password: env('classeviva_pass'),
      cid: env('classeviva_cid'),
      pin: env('classeviva_pin'),
      account: env('classeviva_account'),
    });
  }

  async downloadNoticeAttachment(evtCode, pubId, attachNum, fallbackName) {
    const { data, fileName, contentType } = await this.noticeAttachment(evtCode, pubId, attachNum);
    const name = fallbackName || fileName || `notice_${pubId}_${attachNum}`;
    const safe = path.basename(name).replace(/[^\w.\- ()]/g, '_');

    const dir = env('classeviva_download_dir') || path.join(os.homedir(), 'Downloads', 'classeviva');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${pubId}_${safe}`);
    await writeFile(file, data);
    return { path: file, bytes: data.length, contentType };
  }
}
