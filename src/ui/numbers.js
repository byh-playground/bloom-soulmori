import { STAT } from '../progression/model.js';

// Round at the UI boundary only. Preserve the sign of small non-zero stat
// changes without displaying noisy decimals or a misleading "+0".
export class RaidNumbers {
    static integerText(value, { signed = false, small = false } = {}) {
        const amount = Math.round(Math.abs(value));
        if (amount === 0 && (!small || value === 0)) return '0';
        const sign = value < 0 ? '−' : signed ? '+' : '';
        return amount === 0 ? `${sign}1 미만` : sign + amount;
    }

    static formatStat(id, value, plus = true) {
        const kind = STAT[id].kind;
        const percent = kind === 'pp' || kind === 'mult';
        const n = percent ? value * 100 : value;
        const amount = RaidNumbers.integerText(n, { signed: plus, small: true });
        if (!percent) return amount;
        return amount.endsWith(' 미만') ? amount.replace(' 미만', '%p 미만') : amount + '%p';
    }
    static seconds(remainingMs) {
        return Math.max(0, Math.ceil(remainingMs / 1000)) + '초';
    }
}
export const integerText = RaidNumbers.integerText;
