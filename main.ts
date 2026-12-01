import {
	App,
	Editor,
	MarkdownView,
	Modal,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	TFolder,
	normalizePath,
	requestUrl,
} from "obsidian";
import { findLinkedInUrls, parseLinkedInHtml } from "./linkedin";
import type { PostData } from "./linkedin";

// --- Settings ---

interface LinkedInPostEmbedSettings {
	postsFolder: string;
	authorSubfolders: boolean;
	enableAuthorPages: boolean;
	authorPagesFolder: string;
	authorPageOrder: "newest" | "oldest";
	copyPathToClipboard: boolean;
	openAfterSave: boolean;
	autoPasteEmbed: boolean;
	saveOnPaste: boolean;
	pasteFormat: "blockquote" | "callout" | "plain";
	includePostDate: boolean;
	metadataAtTop: boolean;
	separatorPosition: "none" | "above" | "below" | "both";
}

const DEFAULT_SETTINGS: LinkedInPostEmbedSettings = {
	postsFolder: "LinkedIn",
	authorSubfolders: false,
	enableAuthorPages: true,
	authorPagesFolder: "LinkedIn/Authors",
	authorPageOrder: "newest",
	copyPathToClipboard: true,
	openAfterSave: false,
	autoPasteEmbed: true,
	saveOnPaste: false,
	pasteFormat: "blockquote",
	includePostDate: false,
	metadataAtTop: false,
	separatorPosition: "none",
};

// LinkedIn serves the full public post page (with its JSON-LD) to a regular desktop browser.
const USER_AGENT =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const MEDIA_WIDTH = 600;

function errorMessage(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

// --- Modal ---

class PostUrlModal extends Modal {
	private onSubmit: (url: string, openAfterSave: boolean) => void;
	private openAfterSave: boolean;

	constructor(
		app: App,
		onSubmit: (url: string, openAfterSave: boolean) => void,
		openAfterSave: boolean
	) {
		super(app);
		this.onSubmit = onSubmit;
		this.openAfterSave = openAfterSave;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "Save LinkedIn post" });

		const inputEl = contentEl.createEl("input", {
			type: "text",
			placeholder: "Paste LinkedIn post URL here...",
		});
		inputEl.addClass("li-post-embed-input");

		const controlsRow = contentEl.createDiv({
			cls: "li-post-embed-controls-row",
		});

		const pasteBtn = controlsRow.createEl("button", {
			text: "Paste from clipboard",
		});
		pasteBtn.addClass("mod-cta");
		pasteBtn.addEventListener("click", () => {
			void (async () => {
				try {
					const text = await navigator.clipboard.readText();
					inputEl.value = text;
				} catch {
					new Notice("Clipboard access blocked. Please long-press to paste.");
					inputEl.focus();
				}
			})();
		});

		const openToggle = new Setting(controlsRow)
			.setName("Open after saving")
			.addToggle((toggle) =>
				toggle
					.setValue(this.openAfterSave)
					.onChange((value) => {
						this.openAfterSave = value;
					})
			);
		openToggle.settingEl.addClass("li-post-embed-inline-toggle");

		const submitBtn = contentEl.createEl("button", { text: "Save" });
		submitBtn.addClass("mod-cta");
		submitBtn.addClass("li-post-embed-submit");
		submitBtn.addEventListener("click", () => {
			this.onSubmit(inputEl.value, this.openAfterSave);
			this.close();
		});

		inputEl.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				this.onSubmit(inputEl.value, this.openAfterSave);
				this.close();
			}
		});
	}

	onClose() {
		this.contentEl.empty();
	}
}

// --- Plugin ---

export default class LinkedInPostEmbedPlugin extends Plugin {
	settings: LinkedInPostEmbedSettings = DEFAULT_SETTINGS;

	async onload() {
		await this.loadSettings();

		this.addRibbonIcon("linkedin", "Save LinkedIn post", () => {
			this.openPostUrlModal();
		});

		this.addCommand({
			id: "save-linkedin-post",
			name: "Save LinkedIn post",
			callback: () => {
				this.openPostUrlModal();
			},
		});

		this.addCommand({
			id: "parse-unparsed-linkedin-links",
			name: "Parse unparsed LinkedIn links in current note",
			editorCallback: async (editor: Editor) => {
				await this.parseUnparsedLinks(editor);
			},
		});

		this.addRibbonIcon("scan-search", "Parse unparsed LinkedIn links", async () => {
			const view = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (!view) {
				new Notice("No active Markdown editor.");
				return;
			}
			await this.parseUnparsedLinks(view.editor);
		});

		this.addSettingTab(new LinkedInPostEmbedSettingTab(this.app, this));

		// --- Paste handler ---
		this.registerEvent(
			this.app.workspace.on(
				"editor-paste",
				async (
					evt: ClipboardEvent,
					editor: Editor,
					_info: MarkdownView
				) => {
					if (evt.defaultPrevented) return;
					if (!this.settings.autoPasteEmbed) return;

					const text =
						evt.clipboardData?.getData("text/plain") ?? "";

					if (!text.trim()) return;

					const matches = findLinkedInUrls(text);
					if (matches.length === 0) return;

					// Prevent default paste — we handle it
					evt.preventDefault();

					// Record cursor before replacement
					const fromCursor = editor.getCursor("from");

					// Insert raw text as placeholder
					editor.replaceSelection(text);

					const toCursor = editor.getCursor("to");

					const uniqueUrls = Array.from(new Set(matches));
					const fetchNotice = new Notice(
						uniqueUrls.length > 1
							? `Fetching ${uniqueUrls.length} LinkedIn posts… ⌛`
							: "Fetching LinkedIn post… ⌛",
						0 // Duration 0 = stays until dismissed
					);

					try {
						const results = await Promise.allSettled(
							uniqueUrls.map((url) => this.fetchPostData(url))
						);

						let newText = text;
						let hasErrors = false;
						const successfulPosts: PostData[] = [];

						for (let i = 0; i < uniqueUrls.length; i++) {
							const res = results[i];
							const url = uniqueUrls[i];
							if (res.status === "fulfilled") {
								const formatted = this.formatPostEmbed(res.value, this.settings.pasteFormat);
								// Surround with newlines so it renders as a block element
								newText = newText.split(url).join("\n\n" + formatted + "\n\n");
								successfulPosts.push(res.value);
							} else {
								hasErrors = true;
								console.error(`[LinkedInPostEmbed] ${url}:`, res.reason);
							}
						}

						// Clean up excessive newlines caused by consecutive replacements
						newText = newText.replace(/\n{3,}/g, "\n\n");

						// Safety: verify the pasted text is still at the recorded position
						const currentText = editor.getRange(fromCursor, toCursor);
						if (currentText === text) {
							editor.replaceRange(newText, fromCursor, toCursor);
						} else {
							// User edited the area during fetch — insert at cursor
							new Notice(
								"LinkedIn posts fetched. Original position changed; inserting at cursor."
							);
							editor.replaceSelection("\n" + newText);
						}

						fetchNotice.hide();

						if (hasErrors) {
							new Notice("Some LinkedIn links could not be fetched and were left as-is.");
						}

						if (this.settings.saveOnPaste && successfulPosts.length > 0) {
							void Promise.allSettled(
								successfulPosts.map((data) =>
									this.savePostAsNote(data).catch((e) => {
										console.error("[LinkedInPostEmbed] Failed to save pasted post:", e);
									})
								)
							);
						}
					} catch {
						fetchNotice.hide();
						new Notice("Failed to fetch LinkedIn posts, links left as-is.");
					}
				}
			)
		);
	}

	// --- Data fetching ---

	async fetchPostData(postUrl: string): Promise<PostData> {
		const url = postUrl.trim();
		const response = await this.requestWithRetries(
			() =>
				requestUrl({
					url,
					headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
					throw: false,
				}),
			2,
			1000
		);
		if (response.status === 999 || response.status === 429) {
			throw new Error("LinkedIn is rate-limiting requests, try again later");
		}
		if (response.status >= 400) {
			throw new Error(`LinkedIn returned HTTP ${response.status}`);
		}
		return parseLinkedInHtml(response.text, url);
	}

	private formatDate(iso: string): string | null {
		const d = new Date(iso);
		if (!iso || isNaN(d.getTime())) return null;
		const datePart = d.toLocaleDateString("en-US", {
			year: "numeric",
			month: "short",
			day: "numeric",
		});
		if (!this.settings.includePostDate) return datePart;
		const timePart = d.toLocaleTimeString("en-US", {
			hour: "numeric",
			minute: "2-digit",
		});
		return `${datePart} · ${timePart}`;
	}

	// --- Shared utilities ---

	debounce<T extends (...args: unknown[]) => unknown>(func: T, wait: number): (...args: Parameters<T>) => void {
		let timeout: number | undefined;
		return (...args: Parameters<T>) => {
			if (timeout !== undefined) window.clearTimeout(timeout);
			timeout = window.setTimeout(() => func(...args), wait);
		};
	}

	async fetchWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
		const timeout = new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error(`Request timed out after ${ms}ms`)), ms)
		);
		return Promise.race([promise, timeout]);
	}

	async requestWithRetries<T>(
		fn: () => Promise<T>,
		retries: number,
		delay: number
	): Promise<T> {
		for (let i = 0; i < retries; i++) {
			try {
				return await this.fetchWithTimeout(fn(), 10000);
			} catch (e) {
				if (i === retries - 1) throw e;
				await new Promise((r) => setTimeout(r, delay));
			}
		}
		throw new Error("Max retries exhausted");
	}

	sanitizeFileName(name: string): string {
		return name.replace(/[\\/:*?"<>|#^[\]]/g, "").trim();
	}

	/** File name used for the author page and per-author subfolder. */
	private authorHandle(data: PostData): string {
		return this.sanitizeFileName(data.author_handle || data.author_name);
	}

	private async ensureFolder(path: string): Promise<void> {
		const folder = this.app.vault.getAbstractFileByPath(path);
		if (!folder) {
			await this.app.vault.createFolder(path);
		} else if (!(folder instanceof TFolder)) {
			throw new Error(`${path} exists but is not a folder`);
		}
	}

	// --- Formatting ---

	/** Author label, wiki-linked to the author page when author pages are enabled. */
	authorLink(data: PostData, label: string): string {
		if (!this.settings.enableAuthorPages) return label;
		const target = normalizePath(`${this.settings.authorPagesFolder}/${this.authorHandle(data)}`);
		// "[", "]" and "|" would break the wiki-link alias
		return `[[${target}|${label.replace(/[[\]|]/g, "")}]]`;
	}

	/** Post text followed by its image embeds. */
	private postBody(data: PostData): string {
		const images = data.image_urls.map((u) => `![Embedded Media|${MEDIA_WIDTH}](${u})`);
		return [data.text, ...images].filter(Boolean).join("\n\n");
	}

	formatPostEmbed(
		data: PostData,
		format: "blockquote" | "callout" | "plain"
	): string {
		const author = this.authorLink(data, data.author_name);
		const date = this.formatDate(data.date);
		const body = this.postBody(data);
		const footer = `— ${author}${this.settings.includePostDate && date ? ` — ${date}` : ""} ([Source](${data.url}))`;
		const lines = body.replace(/\n/g, "\n> ");

		let result: string;
		switch (format) {
			case "callout": {
				const displayDate =
					date ??
					new Date().toLocaleDateString("en-US", {
						year: "numeric",
						month: "short",
						day: "numeric",
					});
				result = this.settings.metadataAtTop
					? `> [!quote] ${author} — ${displayDate}\n> ${footer}\n>\n> ${lines}`
					: `> [!quote] ${author} — ${displayDate}\n> ${lines}\n>\n> ${footer}`;
				break;
			}
			case "plain":
				result = this.settings.metadataAtTop ? `${footer}\n\n${body}` : `${body}\n\n${footer}`;
				break;
			case "blockquote":
			default:
				result = this.settings.metadataAtTop ? `> ${footer}\n>\n> ${lines}` : `> ${lines}\n> ${footer}`;
				break;
		}

		const sep = this.settings.separatorPosition;
		if (sep === "above" || sep === "both") result = `---\n${result}`;
		if (sep === "below" || sep === "both") result = `${result}\n---`;

		return result;
	}

	createMarkdownBody(data: PostData): string {
		const footer = `[View original](${data.url})`;
		return [
			`# LinkedIn post by ${this.authorLink(data, data.author_name)}`,
			"",
			...(this.settings.metadataAtTop ? [footer, ""] : []),
			`> ${this.postBody(data).replace(/\n/g, "\n> ")}`,
			...(this.settings.metadataAtTop ? [] : ["", footer]),
			"",
		].join("\n");
	}

	// --- Parse unparsed LinkedIn links in-place ---

	async parseUnparsedLinks(editor: Editor): Promise<void> {
		const content = editor.getValue();
		const allUrls = findLinkedInUrls(content);

		if (allUrls.length === 0) {
			new Notice("No LinkedIn post links found in the current note.");
			return;
		}

		// A URL is "already parsed" if it appears inside a markdown link [text](URL)
		const bareUrls = allUrls.filter((url) => {
			const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			const insideMdLink = new RegExp(`\\]\\(${escapedUrl}\\)`);
			return !insideMdLink.test(content);
		});

		const uniqueUrls = Array.from(new Set(bareUrls));

		if (uniqueUrls.length === 0) {
			new Notice("All LinkedIn links in this note are already parsed.");
			return;
		}

		const parseNotice = new Notice(`Fetching ${uniqueUrls.length} LinkedIn post(s)… ⌛`, 0);

		// Process in chunks of 3 to avoid tripping LinkedIn's rate limiting
		const results: PromiseSettledResult<PostData>[] = [];
		const chunkSize = 3;
		for (let i = 0; i < uniqueUrls.length; i += chunkSize) {
			const chunk = uniqueUrls.slice(i, i + chunkSize);
			const chunkResults = await Promise.allSettled(chunk.map((url) => this.fetchPostData(url)));
			results.push(...chunkResults);
			if (i + chunkSize < uniqueUrls.length) {
				await new Promise((r) => setTimeout(r, 1500));
			}
		}

		parseNotice.hide();

		let newContent = content;
		let hasErrors = false;
		const successfulPosts: PostData[] = [];

		for (let i = 0; i < uniqueUrls.length; i++) {
			const res = results[i];
			const url = uniqueUrls[i];
			if (res.status === "fulfilled") {
				const formatted = this.formatPostEmbed(res.value, this.settings.pasteFormat);
				newContent = newContent.split(url).join("\n\n" + formatted + "\n\n");
				successfulPosts.push(res.value);
			} else {
				hasErrors = true;
				console.error(`[LinkedInPostEmbed] ${url}:`, res.reason);
			}
		}

		newContent = newContent.replace(/\n{3,}/g, "\n\n");
		editor.setValue(newContent);

		if (hasErrors) {
			new Notice("Some LinkedIn links could not be fetched and were left as raw links.");
		}

		// Write notes sequentially to prevent vault index race conditions
		if (successfulPosts.length > 0) {
			let savedCount = 0;
			for (const data of successfulPosts) {
				try {
					await this.savePostAsNote(data);
					savedCount++;
				} catch (e) {
					console.error("[LinkedInPostEmbed] Failed to save parsed post as note:", e);
				}
			}
			new Notice(`Parsed ${successfulPosts.length} LinkedIn post(s). ${savedCount} saved as note(s).`);
		} else {
			new Notice("No new LinkedIn posts were successfully parsed.");
		}
	}

	// --- Save as note ---

	openPostUrlModal() {
		new PostUrlModal(
			this.app,
			(postUrl: string, openAfterSave: boolean) => {
				if (!postUrl.trim()) {
					new Notice("Please enter a LinkedIn post URL");
					return;
				}

				const modalNotice = new Notice("Fetching LinkedIn post… ⌛", 0);
				void (async () => {
					try {
						const postData = await this.fetchPostData(postUrl);
						modalNotice.hide();
						const savedPath = await this.savePostAsNote(postData);
						new Notice("LinkedIn post saved!");

						if (this.settings.copyPathToClipboard) {
							const wikiLink = `[[${savedPath.replace(/\.md$/, "")}]]`;
							await navigator.clipboard.writeText(wikiLink);
							new Notice("Wiki link copied to clipboard!");
						}

						if (openAfterSave) {
							const file = this.app.vault.getAbstractFileByPath(savedPath);
							if (file && file instanceof TFile) {
								await this.app.workspace.getLeaf().openFile(file);
							}
						}
					} catch (e) {
						modalNotice.hide();
						console.error("[LinkedInPostEmbed]", e);
						new Notice(`Could not save LinkedIn post: ${errorMessage(e)}`);
					}
				})();
			},
			this.settings.openAfterSave
		).open();
	}

	async savePostAsNote(data: PostData): Promise<string> {
		const postsFolder = normalizePath(
			this.settings.authorSubfolders
				? `${this.settings.postsFolder}/${this.authorHandle(data)}`
				: this.settings.postsFolder
		);
		await this.ensureFolder(postsFolder);

		// Collapse newlines/whitespace so the first 50 characters make a valid one-line name
		const sanitized = this.sanitizeFileName(
			`${data.author_name} - ${data.text.replace(/\s+/g, " ").slice(0, 50)}`
		);
		let filePath = normalizePath(`${postsFolder}/${sanitized}.md`);

		// Avoid overwriting
		let counter = 1;
		while (this.app.vault.getAbstractFileByPath(filePath)) {
			filePath = normalizePath(`${postsFolder}/${sanitized} (${counter}).md`);
			counter++;
		}

		const file = await this.app.vault.create(filePath, this.createMarkdownBody(data));
		await this.applyPostFrontmatter(file, data);

		if (this.settings.enableAuthorPages) {
			try {
				await this.saveToAuthorPage(data, filePath);
			} catch (e) {
				console.error("[LinkedInPostEmbed] Failed to update author page:", e);
				new Notice("LinkedIn post saved, but author page update failed.");
			}
		}

		return filePath;
	}

	async saveToAuthorPage(data: PostData, individualNotePath: string): Promise<void> {
		const authorPagesFolder = normalizePath(this.settings.authorPagesFolder);
		const { authorPageOrder } = this.settings;
		await this.ensureFolder(authorPagesFolder);

		const authorFilePath = normalizePath(`${authorPagesFolder}/${this.authorHandle(data)}.md`);

		// The embed link (without .md extension for Obsidian wiki-link)
		const embedLink = `![[${individualNotePath.replace(/\.md$/, "")}]]`;

		const existingFile = this.app.vault.getAbstractFileByPath(authorFilePath);

		if (existingFile && existingFile instanceof TFile) {
			await this.app.vault.process(existingFile, (currentContent) => {
				// Skip if this embed already exists on the author page
				if (currentContent.includes(embedLink)) return currentContent;

				if (authorPageOrder === "newest") {
					// Insert right after the heading line (# LinkedIn posts by ...)
					const headingMatch = currentContent.match(/^(#\s+LinkedIn posts by .+\n)/m);
					if (headingMatch && headingMatch.index !== undefined) {
						const insertPos = headingMatch.index + headingMatch[0].length;
						return currentContent.slice(0, insertPos) +
							"\n" + embedLink + "\n" +
							currentContent.slice(insertPos);
					}
					// No heading found — prepend after frontmatter
					const fmEnd = currentContent.indexOf("---", currentContent.indexOf("---") + 3);
					if (fmEnd !== -1) {
						const insertPos = currentContent.indexOf("\n", fmEnd) + 1;
						return currentContent.slice(0, insertPos) +
							"\n" + embedLink + "\n" +
							currentContent.slice(insertPos);
					}
					return embedLink + "\n\n" + currentContent;
				}
				// Oldest first — append at end
				return currentContent.trimEnd() + "\n\n" + embedLink + "\n";
			});
		} else {
			const body = [`# LinkedIn posts by ${data.author_name}`, "", embedLink, ""].join("\n");
			const file = await this.app.vault.create(authorFilePath, body);
			await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
				fm.author = data.author_name;
				fm.author_handle = data.author_handle;
				fm.author_url = data.author_url;
			});
		}
	}

	private async applyPostFrontmatter(file: TFile, data: PostData): Promise<void> {
		const now = new Date().toISOString();
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			fm.author = data.author_name;
			fm.author_url = data.author_url;
			fm.post_url = data.url;
			fm.saved_at = now;
			fm.post_date = this.formatDate(data.date) ?? "";
		});
	}

	// --- Settings persistence ---

	async loadSettings() {
		const saved = (await this.loadData()) as Partial<LinkedInPostEmbedSettings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

// --- Settings Tab ---

class LinkedInPostEmbedSettingTab extends PluginSettingTab {
	plugin: LinkedInPostEmbedPlugin;

	constructor(app: App, plugin: LinkedInPostEmbedPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName("Save to note").setHeading();

		new Setting(containerEl)
			.setName("Posts folder")
			.setDesc("Folder where saved LinkedIn posts are stored.")
			.addText((text) => {
				text.setPlaceholder("LinkedIn").setValue(this.plugin.settings.postsFolder);
				const debouncedSave = this.plugin.debounce(async (value: string) => {
					this.plugin.settings.postsFolder = value || DEFAULT_SETTINGS.postsFolder;
					await this.plugin.saveSettings();
				}, 500);
				text.onChange(debouncedSave);
			});

		new Setting(containerEl)
			.setName("Per-author subfolders")
			.setDesc("Save each post into a subfolder of the posts folder named after the author's profile name (e.g. LinkedIn/janedoe/).")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.authorSubfolders)
					.onChange(async (value) => {
						this.plugin.settings.authorSubfolders = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Enable author pages")
			.setDesc("Create a per-author page that aggregates all saved posts from each author using embedded transclusion.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableAuthorPages)
					.onChange(async (value) => {
						this.plugin.settings.enableAuthorPages = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Author pages folder")
			.setDesc("Folder where per-author aggregation pages are stored.")
			.addText((text) => {
				// eslint-disable-next-line obsidianmd/ui/sentence-case -- a folder path, not prose
				text.setPlaceholder("LinkedIn/Authors").setValue(this.plugin.settings.authorPagesFolder);
				const debouncedSave = this.plugin.debounce(async (value: string) => {
					this.plugin.settings.authorPagesFolder = value || DEFAULT_SETTINGS.authorPagesFolder;
					await this.plugin.saveSettings();
				}, 500);
				text.onChange(debouncedSave);
			});

		new Setting(containerEl)
			.setName("Author page order")
			.setDesc("Whether new posts are added at the top (newest first) or bottom (oldest first) of the author page.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("newest", "Newest first")
					.addOption("oldest", "Oldest first")
					.setValue(this.plugin.settings.authorPageOrder)
					.onChange(async (value: string) => {
						this.plugin.settings.authorPageOrder = value as "newest" | "oldest";
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Copy wiki link to clipboard")
			.setDesc("Copy a wiki-link to the saved note after saving a post.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.copyPathToClipboard)
					.onChange(async (value) => {
						this.plugin.settings.copyPathToClipboard = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Open note after saving")
			.setDesc("Automatically open the saved post note.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.openAfterSave)
					.onChange(async (value) => {
						this.plugin.settings.openAfterSave = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl).setName("Paste to embed").setHeading();

		new Setting(containerEl)
			.setName("Auto-embed pasted LinkedIn links")
			.setDesc("When you paste a LinkedIn post URL, fetch the post and replace the URL with formatted content.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.autoPasteEmbed)
					.onChange(async (value) => {
						this.plugin.settings.autoPasteEmbed = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Save pasted posts as notes")
			.setDesc("Also save each pasted post as a note file and update the author page (like the save LinkedIn post command).")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.saveOnPaste)
					.onChange(async (value) => {
						this.plugin.settings.saveOnPaste = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Paste embed format")
			.setDesc("Choose how pasted posts are formatted in the editor.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("blockquote", "Blockquote")
					.addOption("callout", "Callout")
					.addOption("plain", "Plain text")
					.setValue(this.plugin.settings.pasteFormat)
					.onChange(async (value: string) => {
						this.plugin.settings.pasteFormat = value as "blockquote" | "callout" | "plain";
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Include date and time")
			.setDesc("Append the posted date and time to the pasted post embed (and callout header).")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.includePostDate)
					.onChange(async (value) => {
						this.plugin.settings.includePostDate = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Place metadata at top")
			.setDesc("Place the author and source above the post text instead of below it.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.metadataAtTop)
					.onChange(async (value) => {
						this.plugin.settings.metadataAtTop = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Horizontal rule separators")
			.setDesc("Add --- separators above and/or below each embedded post.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("none", "None")
					.addOption("above", "Above")
					.addOption("below", "Below")
					.addOption("both", "Above & below")
					.setValue(this.plugin.settings.separatorPosition)
					.onChange(async (value: string) => {
						this.plugin.settings.separatorPosition = value as "none" | "above" | "below" | "both";
						await this.plugin.saveSettings();
					})
			);
	}
}
