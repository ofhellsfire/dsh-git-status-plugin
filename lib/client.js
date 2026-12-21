/**
 * dsh-git-status-plugin, browser half.
 *
 * Hand-written in the DSH client module format (the same shape tsdown emits
 * for other dsh.client packages), so the plugin needs no build step.
 *
 * Renders "<dot> <branch>" for the Session's working directory:
 *  - running Session: in `conversation.composer.dock`, the stats row under the
 *    input box (pushed after the context meter with CSS `order`);
 *  - New Session screen: in `conversation.hero.options`, right-aligned on the
 *    workspace / mode row above the input box.
 * Green dot = clean working tree, yellow dot = uncommitted changes.
 */
window.__ModuleLoader__.load({
	id: "dsh-git-status-plugin",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const React = require("react");
		const h = React.createElement;

		/** Document-relative: the GUI is served with <base href="./">. */
		const STATUS_URL = "api/dsh-git-status/status?path=";
		const POLL_MS = 3000;
		const FETCH_TIMEOUT_MS = 10000;
		const CLEAN_COLOR = "#22c55e";
		const DIRTY_COLOR = "#eab308";

		// ---- shared per-directory status store -------------------------------

		/** @type {Map<string, { value: any, listeners: Set<Function>, inflight: boolean, timer: any }>} */
		const entries = new Map();

		function sameStatus(a, b) {
			if (a === b) return true;
			if (!a || !b) return false;
			return a.repo === b.repo && a.branch === b.branch && a.dirty === b.dirty && a.detached === b.detached;
		}

		function refresh(path) {
			const entry = entries.get(path);
			if (!entry || entry.inflight) return;
			if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
			entry.inflight = true;
			fetch(STATUS_URL + encodeURIComponent(path), {
				credentials: "same-origin",
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
			})
				.then((response) => (response.ok ? response.json() : { repo: false }))
				.catch(() => undefined)
				.then((value) => {
					entry.inflight = false;
					// A failed request keeps the last known answer.
					if (value === undefined || sameStatus(entry.value, value)) return;
					entry.value = value;
					for (const listener of entry.listeners) listener(value);
				});
		}

		function subscribe(path, listener) {
			let entry = entries.get(path);
			if (!entry) {
				entry = { value: undefined, listeners: new Set(), inflight: false, timer: undefined };
				entries.set(path, entry);
			}
			entry.listeners.add(listener);
			if (entry.timer === undefined) {
				entry.timer = setInterval(() => refresh(path), POLL_MS);
				refresh(path);
			}
			return () => {
				entry.listeners.delete(listener);
				if (entry.listeners.size === 0) {
					clearInterval(entry.timer);
					entry.timer = undefined;
				}
			};
		}

		function refreshAll() {
			for (const [path, entry] of entries) if (entry.listeners.size > 0) refresh(path);
		}

		function useGitStatus(path, running) {
			const [value, setValue] = React.useState(() => (path ? entries.get(path)?.value : undefined));
			React.useEffect(() => {
				if (!path) {
					setValue(undefined);
					return undefined;
				}
				setValue(entries.get(path)?.value);
				return subscribe(path, setValue);
			}, [path]);
			// A turn starting or finishing is the most likely moment for changes.
			React.useEffect(() => {
				if (path) refresh(path);
			}, [path, running]);
			return value;
		}

		// ---- components -------------------------------------------------------

		/**
		 * The Session's directory, resolved like DSH's own Environment panel:
		 * current working directory, else the directory the Session was created
		 * in, else the Workspace that lists it.
		 */
		function useSessionPath(props) {
			const { sessionId, useProjection, useSessions, useWorkspaces } = props;
			const current = useProjection ? useProjection("workingDirectory") : undefined;
			const createdIn = useSessions ? useSessions((s) => (sessionId ? s.byId?.[sessionId]?.cwd : undefined)) : undefined;
			const workspacePath = useWorkspaces
				? useWorkspaces((s) => (sessionId ? s.items?.find((item) => item.sessionIds?.includes(sessionId))?.path : undefined))
				: undefined;
			const path = current ?? createdIn ?? workspacePath;
			return typeof path === "string" && path !== "" ? path : undefined;
		}

		function GitBadge({ status, placement }) {
			if (!status || !status.repo || !status.branch) return null;
			const dirty = status.dirty === true;
			const title = (status.detached ? "Detached HEAD at " : "Branch ") + status.branch + (dirty ? " (uncommitted changes)" : " (clean)");
			return h(
				"span",
				{
					"data-git-status": dirty ? "dirty" : "clean",
					title,
					style: {
						display: "inline-flex",
						alignItems: "center",
						gap: 6,
						minWidth: 0,
						maxWidth: 280,
						padding: placement === "dock" ? "1px 8px" : "0 4px",
						// After the context meter in the dock row (a flex container).
						order: placement === "dock" ? 999 : undefined,
						color: "var(--dsw-alias-label-tertiary, #888)",
						fontSize: "calc(var(--dsh-content-font-size-secondary, 13px) - 1px)",
						lineHeight: "calc(20px + var(--dsh-content-font-delta-secondary, 0px))",
						whiteSpace: "nowrap",
					},
				},
				h("span", {
					"aria-hidden": true,
					style: {
						width: 8,
						height: 8,
						flex: "none",
						borderRadius: "50%",
						background: dirty ? DIRTY_COLOR : CLEAN_COLOR,
					},
				}),
				h("span", { style: { overflow: "hidden", textOverflow: "ellipsis" } }, status.branch),
			);
		}

		function makeSlotBadge(placement) {
			return function GitStatusSlot(props) {
				const path = useSessionPath(props);
				const running = props.useSession ? props.useSession((s) => s.running) : false;
				const status = useGitStatus(path, running);
				return h(GitBadge, { status, placement });
			};
		}

		const DockBadge = makeSlotBadge("dock");
		const HeroBadge = makeSlotBadge("hero");

		// ---- plugin -------------------------------------------------------------

		const inject = ["slots"];

		function apply(ctx) {
			ctx.effect(() => {
				const onVisible = () => refreshAll();
				window.addEventListener("focus", onVisible);
				document.addEventListener("visibilitychange", onVisible);
				return () => {
					window.removeEventListener("focus", onVisible);
					document.removeEventListener("visibilitychange", onVisible);
				};
			}, "dsh-git-status: focus refresh");
			ctx.effect(() => () => {
				for (const entry of entries.values()) clearInterval(entry.timer);
				entries.clear();
			}, "dsh-git-status: store");

			ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
				name: "conversation.composer.dock",
				id: "git-status",
				order: 100,
			}, DockBadge));
			ctx.slots.inject("conversation.hero.options", () => ctx.slots.register({
				name: "conversation.hero.options",
				id: "git-status",
				order: 100,
			}, HeroBadge));
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
