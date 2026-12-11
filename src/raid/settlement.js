// A prediction may end the simulated battle, but cannot end or settle the online session.
export function createConfirmedRaidSettlement(commit) {
    let result = null;
    return {
        get result() {
            return result;
        },
        observe(raid, confirmedBoundary, capture) {
            if (
                result ||
                raid.status === 'playing' ||
                !Number.isSafeInteger(raid.finishedAt) ||
                !Number.isSafeInteger(confirmedBoundary) ||
                raid.finishedAt >= confirmedBoundary
            ) {
                return false;
            }
            result = Object.freeze({ ...capture() });
            commit(result);
            return true;
        },
    };
}
