import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ClasseViva as Base, addDays, iso, parseDate, today } from '@open-viva/js-sdk';

export { addDays, iso, parseDate, today };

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

  // skips the request when the homework is already in the wanted state
  async setHomeworkDone(evtId, done = true) {
    const before = await this.homework(evtId);
    if (!before) throw new Error(`homework ${evtId} not found`);
    if (!!before.homeworkMarkedDone === done) return { item: before, changed: false };
    const item = await super.setHomeworkDone(before, done);
    return { item: item ?? { ...before, homeworkMarkedDone: done }, changed: true };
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
