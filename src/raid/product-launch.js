import { importCommunityGame } from '../vendor/community/bridge.js';
import { RaidJoinError, RaidSessionInvalidError } from './entry.js';
import { RaidRecoveryCard } from '../ui/online-raid-ui.js';
import { RAID_COMPATIBILITY } from './network-settings.js';
import { PartyRun } from '../community/party-run.js';
import { ProgressionProfile, RaidLoadout } from '../progression/model.js';
export class ProductRaidLaunch {
    #ports;
    #partyRun;
    constructor(ports) {
        this.#ports = ports;
    }
    async #retryProductRaid(outcome) {
        await this.#ports.startAttempt(this.#ports.resultRaidAction(outcome).tier);
    }
    async #onlineSocket() {
        return this.#ports.product.run?.mode === 'online' &&
            this.#ports.query.get('browserStar') !== 'wss' &&
            typeof globalThis.RTCPeerConnection === 'function'
            ? this.#ports.loadBrowserSocket()
            : undefined;
    }
    async #launchRaid(partyRun) {
        const locked = this.#ports.community?.mode || this.#ports.product.run?.privateChannel;
        if (this.#ports.product.run?.mode === 'online') {
            if (this.#ports.product.run.version !== RAID_COMPATIBILITY.version) {
                if (locked) throw new RaidJoinError('진행 중인 도전의 버전이 다릅니다.');
                return this.#ports.replaceActiveOnlineRun();
            }
            if (!this.#ports.healthUrl)
                throw new RaidJoinError('온라인 서버 설정을 확인하지 못했어요.');
        }
        try {
            const { mountRaid } = await importCommunityGame();
            const openBrowserRaidSocket = await this.#onlineSocket();
            await mountRaid({
                firstRaid: Boolean(
                    this.#ports.product.run && !this.#ports.account.data.clears.some(Boolean),
                ),
                rehearsal: this.#ports.rehearsal,
                launchSeed: this.#ports.product.run?.seed ?? 1209,
                launchProfile: RaidLoadout.computeProfile(
                    this.#ports.product.run?.loadout ??
                        ProgressionProfile.getLoadout(ProgressionProfile.defaultProfile(1)),
                    this.#ports.laboratory
                        ? this.#ports.query.get('look')
                        : this.#ports.product.run?.look,
                ),
                dungeonTier: this.#ports.product.tier,
                activeRun: this.#ports.product.run,
                onlineConfig:
                    this.#ports.product.run?.mode === 'online'
                        ? {
                              healthUrl: this.#ports.healthUrl,
                              guest: this.#ports.guestProfile.get(),
                              openBrowserRaidSocket,
                              partyRun,
                          }
                        : null,
                preview: this.#ports.preview,
                guidedPreview: this.#ports.guidedPreview,
                appMode: this.#ports.product.mode,
                routeTo: this.#ports.routeTo,
                returnToCommunity: this.#ports.community?.requestReturn,
                completeProductRaid: this.#ports.completeProductRaid,
                abandonDisconnectedRaid: this.#ports.abandonDisconnectedRaid,
                saveFieldLoot: this.#ports.saveFieldLoot,
                retryProductRaid: this.#retryProductRaid.bind(this),
                resultRaidAction: this.#ports.resultRaidAction,
                showStatus: this.#ports.showStatus,
                readonlyTile: this.#ports.rewardTile,
                getItem: (id) => ProgressionProfile.itemOf(this.#ports.account.data, id),
                reloadAfterConflict: async () => {
                    await this.#ports.account.reloadAfterConflict();
                },
            });
        } catch (error) {
            if (locked || !(error instanceof RaidSessionInvalidError)) throw error;
            await this.#ports.replaceActiveOnlineRun(error.channel);
        }
    }
    async enter() {
        const launchRaid = this.#launchRaid.bind(this);

        try {
            if (this.#ports.directEntry) await this.#admit();
            if (this.#ports.product.mode !== 'menu') await launchRaid(this.#partyRun);
            this.#ports.community?.ready();
        } catch (error) {
            await this.#recover(error);
        }
    }
    async #admit() {
        if (!this.#ports.account.available)
            throw new RaidJoinError('저장 데이터를 열 수 없습니다. 기존 기록은 유지됩니다.');
        this.#ports.loadingEl.hidden = false;
        this.#ports.loadingEl.textContent = '레이드에 연결하는 중…';
        if (this.#ports.community.party)
            this.#partyRun = await PartyRun.prepare({
                community: this.#ports.community,
                healthUrl: this.#ports.healthUrl,
                profile: this.#ports.current(),
                mutate: this.#ports.mutate,
            });
        const ticket = this.#partyRun ? this.#partyRun.run : await this.#ports.startAttempt();
        if (!ticket || this.#ports.community.signal.aborted)
            throw new RaidJoinError('레이드 입장이 취소되었어요.');
        this.#ports.product.enter(ticket, Boolean(this.#partyRun));
        history.replaceState(null, '', '#/raid/' + this.#ports.product.run.id);
        document.body.classList.add('product-raid');
    }
    async #recover(error) {
        if (!(error instanceof RaidJoinError)) console.error(error);
        if (this.#ports.community?.party) {
            this.#partyRun?.close();
            await this.#ports.community.requestReturn();
        } else if (this.#ports.preview) {
            if (parent !== window) parent.postMessage({ type: 'soulmori-demo-failed' }, '*');
        } else {
            this.#ports.loadingEl.hidden = false;
            new RaidRecoveryCard(
                this.#ports.loadingEl,
                error instanceof RaidJoinError ? error.message : '게임 실행 오류: ' + error.message,
                true,
                this.#ports.community?.requestReturn ?? (() => this.#ports.routeTo('/')),
                this.#ports.product.run?.mode === 'online' && error instanceof RaidJoinError
                    ? this.#ports.abandonDisconnectedRaid
                    : undefined,
            ).showRaidRecovery();
            if (this.#ports.community) {
                this.#ports.loadingEl.querySelector('[data-recovery-back]').textContent =
                    '마을로 돌아가기';
                this.#ports.community.ready();
            }
        }
    }
}
