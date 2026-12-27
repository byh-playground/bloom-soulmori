import { ProductMenu } from './ui/product-menu.js';
import { ProductRaidLaunch } from './raid/product-launch.js';
import { GearMenuSelection } from './ui/gear-menu-selection.js';
import { Navigation } from './ui/navigation.js';
import { MenuShowcase } from './ui/menu-showcase.js';
import { createRaidSessionActions } from './raid/session-actions.js';
import { MenuActions } from './ui/menu-actions.js';
import { RewardComparisonDialog } from './ui/menu-reward-dialog.js';
import { RaidMenuPages } from './ui/menu-raid-pages.js';
import { EquipmentMenuPages } from './ui/menu-equipment-pages.js';
import { GearMenuView } from './ui/menu-gear-views.js';
import { preparePwaIsolationReload, registerPwa } from './vendor/gamekit/pwa.js';
import { createGuestProfile, formatGuestDisplayTag } from './vendor/gamekit/transport.js';
import { RaidEntryFeedback } from './ui/raid-entry-screen.js';
import { CommunityPanelSession } from './community/panel-session.js';
import { CommunitySession } from './community/session.js';
import { ProductSaveSession, ProductRaidSession, MenuInteraction } from './ui/product-session.js';
import { LOOT, ProgressionProfile } from './progression/model.js';

class SoulmoriApp {
    #menu;
    #renderMenu() {
        this.#menu.renderMenu();
    }
    #routeNow;
    #query;
    #preview;
    #guidedPreview;
    #laboratory;
    #community;
    #guestProfile;
    #healthUrl;
    #homeRoutes;
    #loadingEl;
    #shell;
    #shellContent;
    #shellHead;
    #pwaScope;
    #standalone;
    #appleMobile;
    #pwa;
    #account;
    #product;
    #interaction;
    #current;
    #showStatus;
    #rehearsal;
    #menuState;
    #routeTo;
    #raidPages;
    #gearPages;
    #entryFeedback;
    #menuShowcase;
    #syncDemo;
    #startAttempt;
    #replaceActiveOnlineRun;
    #abandonDisconnectedRaid;
    #saveFieldLoot;
    #completeProductRaid;
    #guestLabel() {
        const { nickname, displayId } = this.#guestProfile.get();
        return nickname + (formatGuestDisplayTag(displayId) ?? '');
    }
    #syncInstallButton() {
        const button = this.#shellContent.querySelector('[data-install-app]');
        if (!button) return;
        const show =
            this.#pwaScope &&
            !this.#standalone.matches &&
            !navigator.standalone &&
            (this.#pwa?.installable || this.#appleMobile);
        if (!show && document.activeElement === button)
            this.#shellContent.querySelector('.main-play')?.focus();
        button.hidden = !show;
    }
    #gearOrigin() {
        const id = history.state?.raidResultId;
        return id && id === this.#current().lastResult?.id ? { raidResultId: id } : null;
    }

    #rewardTile(item) {
        return GearMenuView.rewardTileFor(this.#current(), item);
    }

    #resultRaidAction(outcome, playedTier = this.#product.tier) {
        const { nextTier } = ProgressionProfile.getStageProgress(this.#current());
        const tier = outcome === 'failed' ? Math.min(playedTier, nextTier) : nextTier;
        const label = tier === playedTier ? `${tier}단계 다시 도전` : `다음 도전 · ${tier}단계`;
        return { tier, label };
    }

    #seedNow;
    #shellStatus;
    #raidRoute;
    #artLab;
    #directEntry;
    #mutate;
    #focusMenuHeading;
    #gearDialog;
    #menuActions;
    async #environment() {
        const routeNow = Navigation.routeNow,
            raidRoute = Navigation.raidRoute;
        this.#raidRoute = raidRoute;
        this.#routeNow = routeNow;
        const query = new URLSearchParams(location.search);
        this.#query = query;
        const preview = query.get('preview') === '1';
        this.#preview = preview;
        const guidedPreview = preview && parent !== window && query.get('guide') === '1';
        this.#guidedPreview = guidedPreview;
        const artLab = !preview && ['R1', 'R2', 'R3', 'R4'].includes(query.get('scene'));
        this.#artLab = artLab;
        const laboratory = preview || artLab;
        this.#laboratory = laboratory;
        const community = laboratory
            ? null
            : await new CommunitySession((connection) =>
                  new CommunityPanelSession(connection).openPanel(),
              ).open();
        this.#community = community;
        const guestProfile = laboratory
            ? null
            : createGuestProfile({ gameCode: 'soulmori', locale: 'ko' });
        this.#guestProfile = guestProfile;
        const healthMeta = document.querySelector('meta[name="soulmori-multiplayer-health"]');
        const localRelay = ['localhost', '127.0.0.1'].includes(location.hostname)
            ? query.get('relay')
            : null;
        const healthUrl = localRelay || healthMeta?.content.trim();
        this.#healthUrl = healthUrl;
        const homeRoutes = new Set(['/', '/dungeons', '/equipment', '/forge', '/result']);
        this.#homeRoutes = homeRoutes;
        const seedNow = () => crypto.getRandomValues(new Uint32Array(1))[0];
        this.#seedNow = seedNow;
    }
    #mountShell() {
        const syncInstallButton = this.#syncInstallButton.bind(this);

        const loadingEl = document.getElementById('loading');
        this.#loadingEl = loadingEl;
        const shell = document.getElementById('app-shell');
        this.#shell = shell;
        const shellContent = document.getElementById('app-content');
        this.#shellContent = shellContent;
        const shellStatus = document.getElementById('app-status');
        this.#shellStatus = shellStatus;
        const shellHead = document.getElementById('app-head');
        this.#shellHead = shellHead;
        const pwaScope =
            window.self === window.top && !this.#laboratory && !this.#query.has('debug');
        this.#pwaScope = pwaScope;
        const standalone = matchMedia('(display-mode: standalone)');
        this.#standalone = standalone;
        const appleMobile =
            /iPhone|iPad|iPod/.test(navigator.userAgent) ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        this.#appleMobile = appleMobile;
        const pwa = pwaScope
            ? registerPwa({
                  serviceWorker: './sw.js',
                  onError: (error) => console.warn('PWA:', error.message),
                  onInstallable: syncInstallButton,
              })
            : null;
        this.#pwa = pwa;
        if (pwa) {
            window.addEventListener('appinstalled', syncInstallButton);
            standalone.addEventListener('change', syncInstallButton);
        }
    }
    async #loadProfile() {
        const renderMenu = this.#renderMenu.bind(this);

        const account = new ProductSaveSession();
        this.#account = account;
        const product = new ProductRaidSession();
        this.#product = product;
        const interaction = new MenuInteraction(this.#shellStatus);
        this.#interaction = interaction;
        const current = () => account.data;
        this.#current = current;
        const mutate = account.mutate.bind(account);
        this.#mutate = mutate;
        const showStatus = interaction.showStatus.bind(interaction);
        this.#showStatus = showStatus;
        if (!this.#laboratory)
            await account.load(this.#seedNow, this.#community, () => {
                if (product.mode === 'menu') {
                    showStatus('다른 탭에서 저장이 변경됐어요. 새로고침 후 계속해 주세요.', true);
                    if (!this.#shell.hidden) renderMenu();
                }
            });
    }
    #restoreMode() {
        if (this.#laboratory) {
            this.#product.inspectLab();
            if (this.#preview) {
                document.body.classList.add('preview-mode');
                if (parent !== window) parent.postMessage({ type: 'soulmori-demo-loading' }, '*');
            }
        } else if (this.#account.available) {
            const match = this.#raidRoute(this.#routeNow());
            if (
                match &&
                this.#account.data.run &&
                String(this.#account.data.run.id) === match[1] &&
                (!this.#community?.mode ||
                    (this.#account.data.run.mode ?? 'local') === this.#community.mode)
            ) {
                this.#product.resume(this.#account.data.run);
                document.body.classList.add('product-raid');
            } else if (match) {
                history.replaceState(
                    null,
                    '',
                    this.#account.data.lastResult?.id === Number(match[1]) ? '#/result' : '#/',
                );
            }
        }
    }
    #resolveEntry() {
        const directEntry = Boolean(this.#community?.mode && this.#routeNow() === '/');
        this.#directEntry = directEntry;
        const requestedTier = this.#query.get('tier');
        const validTier = /^[1-9]\d*$/.test(requestedTier) && Number(requestedTier) <= LOOT.tiers;
        const rehearsal = this.#artLab && this.#query.get('scene') === 'R4' && validTier;
        this.#rehearsal = rehearsal;
        this.#product.configureTier(
            (this.#preview || rehearsal) && validTier ? Number(requestedTier) : 1,
        );
    }
    #buildMenus() {
        const renderMenu = this.#renderMenu.bind(this);

        const menuState = new GearMenuSelection();
        this.#menuState = menuState;
        const navigation = new Navigation({
            community: this.#community,
            laboratory: this.#laboratory,
            appMode: this.#directEntry ? 'raid' : this.#product.mode,
            renderMenu,
            shellContent: this.#shellContent,
        });
        const routeTo = navigation.routeTo.bind(navigation),
            focusMenuHeading = navigation.focusMenuHeading.bind(navigation);
        this.#focusMenuHeading = focusMenuHeading;
        this.#routeTo = routeTo;
        const raidPages = new RaidMenuPages(this.#shellContent),
            gearPages = new EquipmentMenuPages(this.#shellContent, menuState),
            entryFeedback = new RaidEntryFeedback(this.#shellContent);
        this.#raidPages = raidPages;
        this.#gearPages = gearPages;
        this.#entryFeedback = entryFeedback;
        const menuShowcase = new MenuShowcase({
            routeNow: this.#routeNow,
            hasPendingEntry: () => this.#interaction.pending !== null,
            isDisabled: () => this.#query.get('preview') === '0',
        });
        this.#menuShowcase = menuShowcase;
        const syncDemo = menuShowcase.sync.bind(menuShowcase);
        this.#syncDemo = syncDemo;
        this.#menu = new ProductMenu({
            gearOrigin: this.#gearOrigin.bind(this),
            current: this.#current,
            resultRaidAction: this.#resultRaidAction.bind(this),
            shell: this.#shell,
            loadingEl: this.#loadingEl,
            product: this.#product,
            routeNow: this.#routeNow,
            homeRoutes: this.#homeRoutes,
            account: this.#account,
            shellHead: this.#shellHead,
            shellContent: this.#shellContent,
            interaction: this.#interaction,
            guestLabel: this.#guestLabel.bind(this),
            entryFeedback: this.#entryFeedback,
            syncInstallButton: this.#syncInstallButton.bind(this),
            syncDemo: this.#syncDemo,
            menuShowcase: this.#menuShowcase,
            raidPages: this.#raidPages,
            menuState: this.#menuState,
            gearPages: this.#gearPages,
            rewardTile: this.#rewardTile.bind(this),
        });
    }
    #buildActions() {
        const account = this.#account;
        const product = this.#product;
        const interaction = this.#interaction;

        const menuShowcase = this.#menuShowcase;

        const {
            startAttempt,
            replaceActiveOnlineRun,
            abandonDisconnectedRaid,
            saveFieldLoot,
            completeProductRaid,
        } = createRaidSessionActions({
            healthUrl: this.#healthUrl,
            entryMode: this.#community?.mode,
            routeNow: this.#routeNow,
            routeTo: this.#routeTo,
            loadingEl: this.#loadingEl,
            shellContent: this.#shellContent,
            shellStatus: this.#shellStatus,
            showStatus: this.#showStatus,
            syncDemo: this.#syncDemo,
            mutate: this.#mutate,
            current: this.#current,
            get appMode() {
                return product.mode;
            },
            get activeRun() {
                return product.run;
            },
            get hasDemo() {
                return menuShowcase.hasFrame;
            },
            get pendingEntry() {
                return interaction.pending;
            },
            set pendingEntry(value) {
                interaction.waitFor(value);
            },
            get changedElsewhere() {
                return account.conflicted;
            },
            updateSave: (change) => account.update(change),
            noteConflict() {
                account.noteConflict();
            },
        });
        this.#startAttempt = startAttempt;
        this.#replaceActiveOnlineRun = replaceActiveOnlineRun;
        this.#abandonDisconnectedRaid = abandonDisconnectedRaid;
        this.#saveFieldLoot = saveFieldLoot;
        this.#completeProductRaid = completeProductRaid;
    }
    #menuPorts() {
        const guestLabel = this.#guestLabel.bind(this);
        const syncInstallButton = this.#syncInstallButton.bind(this);
        const gearOrigin = this.#gearOrigin.bind(this);
        const rewardTile = this.#rewardTile.bind(this);
        const renderMenu = this.#renderMenu.bind(this);

        const account = this.#account;
        const interaction = this.#interaction;

        const gearDialog = document.getElementById('gear-details');
        this.#gearDialog = gearDialog;
        const menuActions = {
            shellContent: this.#shellContent,
            gearDialog,
            guestProfile: this.#guestProfile,
            guestLabel,
            pwa: this.#pwa,
            appleMobile: this.#appleMobile,
            syncInstallButton,
            routeNow: this.#routeNow,
            current: this.#current,
            routeTo: this.#routeTo,
            mutate: this.#mutate,
            renderMenu,
            showStatus: this.#showStatus,
            rewardTile,
            menuState: this.#menuState,
            gearOrigin,
            startAttempt: this.#startAttempt,
            get busy() {
                return account.busy;
            },
            get pendingEntry() {
                return interaction.pending;
            },
            get changedElsewhere() {
                return account.conflicted;
            },
            get dialogReturnFocus() {
                return interaction.focus;
            },
            setDialogFocus(control) {
                interaction.returnFocusTo(control);
            },
            noteConflict() {
                account.noteConflict();
            },
        };
        this.#menuActions = menuActions;
    }
    async #installBrowserEvents() {
        const renderMenu = this.#renderMenu.bind(this);

        const reloadingForIsolation =
            this.#pwa &&
            this.#product.mode === 'menu' &&
            this.#account.available &&
            (await preparePwaIsolationReload())?.();
        if (this.#product.mode === 'menu' && !reloadingForIsolation && !this.#directEntry) {
            document.getElementById('app-home').onclick = () => this.#routeTo('/');
            new MenuActions(this.#menuActions);
            this.#menuShowcase.bind();
            renderMenu();
            if (this.#routeNow() === '/' && matchMedia('(pointer: fine)').matches)
                this.#focusMenuHeading('/');
        }
        if (!this.#laboratory && !reloadingForIsolation) {
            this.#gearDialog.addEventListener('close', () =>
                this.#interaction.focus?.focus({ preventScroll: true }),
            );
            const rewardRoot =
                this.#product.mode === 'raid' || this.#directEntry
                    ? document.getElementById('raid-reward-items')
                    : this.#shellContent;
            rewardRoot.addEventListener('click', (event) => {
                const tile = event.target.closest('[data-reward]');
                if (tile && !this.#account.busy && !this.#interaction.pending)
                    new RewardComparisonDialog(tile, this.#menuActions).showRewardComparison();
            });
            window.addEventListener('hashchange', () => {
                const dialog = document.getElementById('forge-confirm');
                if (dialog.open) dialog.close();
                if (this.#gearDialog.open) this.#gearDialog.close();
                const guestDialog = document.getElementById('guest-confirm');
                if (guestDialog.open) guestDialog.close();
                const match = this.#raidRoute(this.#routeNow());
                if (this.#product.mode === 'menu' && !match) {
                    // A late probe must not launch a raid or clear the new screen's own pending state.
                    this.#interaction.cancelEntry();
                    renderMenu();
                    this.#focusMenuHeading(this.#routeNow());
                } else {
                    location.reload();
                }
            });
        }
    }

    async start() {
        await this.#environment();
        this.#mountShell();
        await this.#loadProfile();
        this.#restoreMode();
        this.#resolveEntry();
        this.#buildMenus();
        this.#buildActions();
        this.#menuPorts();
        await this.#installBrowserEvents();
        await new ProductRaidLaunch({
            loadBrowserSocket: async () =>
                (await import('./raid/relay/browser-star-preview.js')).PreferredRaidSocket.open,
            startAttempt: this.#startAttempt,
            resultRaidAction: this.#resultRaidAction.bind(this),
            product: this.#product,
            query: this.#query,
            community: this.#community,
            replaceActiveOnlineRun: this.#replaceActiveOnlineRun,
            healthUrl: this.#healthUrl,
            account: this.#account,
            rehearsal: this.#rehearsal,
            laboratory: this.#laboratory,
            guestProfile: this.#guestProfile,
            preview: this.#preview,
            guidedPreview: this.#guidedPreview,
            routeTo: this.#routeTo,
            completeProductRaid: this.#completeProductRaid,
            abandonDisconnectedRaid: this.#abandonDisconnectedRaid,
            saveFieldLoot: this.#saveFieldLoot,
            showStatus: this.#showStatus,
            rewardTile: this.#rewardTile.bind(this),
            directEntry: this.#directEntry,
            loadingEl: this.#loadingEl,
            current: this.#current,
            mutate: this.#mutate,
        }).enter();
    }
}
await new SoulmoriApp().start();
