export const WEBSITE_EVENTS = [
	{ key: "valentines-day", label: "Valentine's Day" },
	{ key: "easter", label: "Easter" },
	{ key: "mothers-day", label: "Mother's Day" },
	{ key: "fathers-day", label: "Father's Day" },
	{ key: "thanksgiving", label: "Thanksgiving" },
	{ key: "christmas", label: "Christmas" },
] as const;

export type WebsiteEvent = (typeof WEBSITE_EVENTS)[number]["key"];

export function isWebsiteEvent(value: unknown): value is WebsiteEvent {
	return WEBSITE_EVENTS.some((event) => event.key === value);
}

export function websiteEventLabel(key: WebsiteEvent): string {
	const event = WEBSITE_EVENTS.find((entry) => entry.key === key);
	if (!event) throw new Error(`Unknown website event: ${key}`);
	return event.label;
}
