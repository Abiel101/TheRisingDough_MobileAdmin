import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
	ActivityIndicator,
	Animated,
	FlatList,
	Modal,
	ScrollView,
	StyleSheet,
	Text,
	View,
	useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/auth/auth-context";
import { Avatar } from "@/components/ui/design";
import { NativeButton } from "@/components/ui/native-button";
import { NativeConfirmButton } from "@/components/ui/native-confirm-button";
import { Pressable } from "@/components/ui/pressable";
import { MessageCard, SheetHeader } from "@/components/ui/screen-primitives";
import { websiteEventLabel, type WebsiteEvent } from "@/domain/website-events";
import {
	getActiveWebsiteEvent,
	getWebsiteEventOptionIds,
	getWebsiteEventPublished,
	getWebsiteEventWindow,
	listProducts,
	publishWebsiteEventMenu,
	unpublishWebsiteEventMenu,
	type ProductRecord,
	type WebsiteEventWindow,
} from "@/lib/workspace";
import { colors, spacing } from "@/theme/tokens";

type MenuEntry = {
	key: string;
	name: string;
	products: ProductRecord[];
	isVariantGroup: boolean;
};

type MenuListRow =
	| { key: string; kind: "section"; title: string; count: number }
	| { key: string; kind: "divider" }
	| {
			key: string;
			kind: "products";
			entries: MenuEntry[];
	  };

function menuEntries(products: ProductRecord[]): MenuEntry[] {
	const families = new Map<string, ProductRecord[]>();
	for (const product of products) {
		const match = product.name.match(/^(.+?)\s+\(([^()]+)\)$/);
		if (!match) continue;
		const key = match[1].trim().toLocaleLowerCase();
		const siblings = families.get(key) ?? [];
		siblings.push(product);
		families.set(key, siblings);
	}

	const emittedFamilies = new Set<string>();
	return products.flatMap<MenuEntry>((product) => {
		const match = product.name.match(/^(.+?)\s+\(([^()]+)\)$/);
		if (!match) {
			return [
				{
					key: product.id,
					name: product.name,
					products: [product],
					isVariantGroup: false,
				},
			];
		}
		const familyKey = match[1].trim().toLocaleLowerCase();
		const siblings = families.get(familyKey) ?? [];
		if (siblings.length < 2) {
			return [
				{
					key: product.id,
					name: product.name,
					products: [product],
					isVariantGroup: false,
				},
			];
		}
		if (emittedFamilies.has(familyKey)) return [];
		emittedFamilies.add(familyKey);
		return [
			{
				key: `family:${familyKey}`,
				name: match[1].trim(),
				products: siblings,
				isVariantGroup: true,
			},
		];
	});
}

function productRows(entries: MenuEntry[], selected: boolean): MenuListRow[] {
	const rows: MenuListRow[] = [];
	for (let index = 0; index < entries.length; index += 3) {
		const rowEntries = entries.slice(index, index + 3);
		rows.push({
			key: `${selected ? "selected" : "available"}-${index}`,
			kind: "products",
			entries: rowEntries,
		});
	}
	return rows;
}

function variantLabel(entry: MenuEntry, product: ProductRecord): string {
	if (!entry.isVariantGroup) return product.name;
	return product.name.match(/^.+?\s+\(([^()]+)\)$/)?.[1] ?? product.name;
}

function hasSelectableOptions(product: ProductRecord): boolean {
	return (
		product.options.length > 1 ||
		(product.options.length === 1 &&
			product.options[0].name.toLocaleLowerCase() !== "regular")
	);
}

export default function EventMenuScreen() {
	const { session } = useAuth();
	const ownerId = session?.user.id;
	const { height: windowHeight } = useWindowDimensions();
	const insets = useSafeAreaInsets();
	const [products, setProducts] = useState<ProductRecord[]>([]);
	const [selection, setSelection] = useState<{
		productIds: Set<string>;
		optionIds: Set<string>;
	}>(() => ({ productIds: new Set(), optionIds: new Set() }));
	const [activeEvent, setActiveEvent] = useState<WebsiteEvent>("christmas");
	const [eventWindow, setEventWindow] = useState<WebsiteEventWindow | null>(
		null,
	);
	const [activeEntry, setActiveEntry] = useState<MenuEntry | null>(null);
	const [sheetVisible, setSheetVisible] = useState(false);
	const [sheetClosing, setSheetClosing] = useState(false);
	const [backdropOpacity] = useState(() => new Animated.Value(0));
	const [sheetTranslateY] = useState(() => new Animated.Value(windowHeight));
	const [toastOpacity] = useState(() => new Animated.Value(0));
	const [published, setPublished] = useState(false);
	const [hasDraftChanges, setHasDraftChanges] = useState(false);
	const [entryToRemove, setEntryToRemove] = useState<MenuEntry | null>(null);
	const [loading, setLoading] = useState(true);
	const [publishing, setPublishing] = useState(false);
	const [removingMenu, setRemovingMenu] = useState(false);
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");

	const load = useCallback(async () => {
		if (!ownerId) {
			setLoading(false);
			return;
		}
		setLoading(true);
		try {
			const [event, nextProducts] = await Promise.all([
				getActiveWebsiteEvent(ownerId),
				listProducts(),
			]);
			const [window, isPublished, optionIds] = await Promise.all([
				getWebsiteEventWindow(ownerId, event),
				getWebsiteEventPublished(ownerId, event),
				getWebsiteEventOptionIds(ownerId, event),
			]);
			const menuProductIds = new Set(
				nextProducts
					.filter((product) => product.websiteEventKeys.includes(event))
					.map((product) => product.id),
			);
			const availableOptionIds = new Set(
				nextProducts
					.filter((product) => menuProductIds.has(product.id))
					.flatMap((product) => product.options.map((option) => option.id)),
			);
			const selectedOptionIds = new Set(
				optionIds.filter((optionId) => availableOptionIds.has(optionId)),
			);
			setActiveEvent(event);
			setProducts(nextProducts);
			setSelection({
				productIds: new Set(
					nextProducts
						.filter(
							(product) =>
								product.websiteEventKeys.includes(event) &&
								(!product.options.length ||
									product.options.some((option) =>
										selectedOptionIds.has(option.id),
									)),
						)
						.map((product) => product.id),
				),
				optionIds: selectedOptionIds,
			});
			setEventWindow(window);
			setActiveEntry(null);
			setSheetVisible(false);
			setSheetClosing(false);
			setEntryToRemove(null);
			setPublished(isPublished);
			setHasDraftChanges(false);
			setError("");
			setSuccess("");
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: "Could not load the event menu.",
			);
		} finally {
			setLoading(false);
		}
	}, [ownerId]);

	useFocusEffect(
		useCallback(() => {
			void load();
		}, [load]),
	);

	useEffect(() => {
		if (!sheetVisible) return;
		backdropOpacity.setValue(0);
		sheetTranslateY.setValue(windowHeight);
		const animation = Animated.parallel([
			Animated.timing(backdropOpacity, {
				toValue: 1,
				duration: 220,
				useNativeDriver: true,
			}),
			Animated.spring(sheetTranslateY, {
				toValue: 0,
				damping: 24,
				stiffness: 220,
				useNativeDriver: true,
			}),
		]);
		animation.start();
		return () => animation.stop();
	}, [sheetVisible, backdropOpacity, sheetTranslateY, windowHeight]);

	useEffect(() => {
		if (!success || published) {
			toastOpacity.setValue(0);
			return;
		}
		toastOpacity.setValue(0);
		Animated.timing(toastOpacity, {
			toValue: 1,
			duration: 180,
			useNativeDriver: true,
		}).start();
		const timer = setTimeout(() => {
			Animated.timing(toastOpacity, {
				toValue: 0,
				duration: 180,
				useNativeDriver: true,
			}).start(({ finished }) => {
				if (finished) setSuccess("");
			});
		}, 2500);
		return () => {
			clearTimeout(timer);
			toastOpacity.stopAnimation();
		};
	}, [success, published, toastOpacity]);

	function openEntrySheet(entry: MenuEntry) {
		setActiveEntry(entry);
		setSheetClosing(false);
		setSheetVisible(true);
	}

	function closeEntrySheet() {
		if (!sheetVisible || sheetClosing) return;
		setSheetClosing(true);
		backdropOpacity.stopAnimation();
		sheetTranslateY.stopAnimation();
		Animated.parallel([
			Animated.timing(backdropOpacity, {
				toValue: 0,
				duration: 200,
				useNativeDriver: true,
			}),
			Animated.timing(sheetTranslateY, {
				toValue: windowHeight,
				duration: 220,
				useNativeDriver: true,
			}),
		]).start(({ finished }) => {
			if (finished) {
				setSheetVisible(false);
				setActiveEntry(null);
			}
			setSheetClosing(false);
		});
	}

	const entries = useMemo(() => menuEntries(products), [products]);
	const selectedEntries = useMemo(
		() =>
			entries.filter((entry) =>
				entry.products.some((product) => selection.productIds.has(product.id)),
			),
		[entries, selection.productIds],
	);
	const availableEntries = useMemo(
		() =>
			entries.filter(
				(entry) =>
					!entry.products.some((product) =>
						selection.productIds.has(product.id),
					),
			),
		[entries, selection.productIds],
	);
	const rows = useMemo<MenuListRow[]>(
		() => [
			...(published
				? []
				: [
						{
							key: "selected-heading",
							kind: "section" as const,
							title: "Selected for menu",
							count: selection.productIds.size,
						},
						...productRows(selectedEntries, true),
					]),
			{ key: "menu-divider", kind: "divider" },
			{
				key: "available-heading",
				kind: "section",
				title: "Not selected",
				count: availableEntries.reduce(
					(count, entry) => count + entry.products.length,
					0,
				),
			},
			...productRows(availableEntries, false),
		],
		[
			selectedEntries,
			availableEntries,
			selection.productIds.size,
			published,
		],
	);

	function toggleProduct(product: ProductRecord) {
		const allSelected =
			selection.productIds.has(product.id) &&
			product.options.every((option) => selection.optionIds.has(option.id));
		setSelection((current) => {
			const productIds = new Set(current.productIds);
			const optionIds = new Set(current.optionIds);
			if (allSelected) {
				productIds.delete(product.id);
				product.options.forEach((option) => optionIds.delete(option.id));
			} else {
				productIds.add(product.id);
				product.options.forEach((option) => optionIds.add(option.id));
			}
			return { productIds, optionIds };
		});
		setHasDraftChanges(true);
		setSuccess("");
	}

	function toggleEntry(entry: MenuEntry) {
		const allSelected = entry.products.every(
			(product) =>
				selection.productIds.has(product.id) &&
				product.options.every((option) => selection.optionIds.has(option.id)),
		);
		setSelection((current) => {
			const productIds = new Set(current.productIds);
			const optionIds = new Set(current.optionIds);
			for (const product of entry.products) {
				if (allSelected) {
					productIds.delete(product.id);
					product.options.forEach((option) => optionIds.delete(option.id));
				} else {
					productIds.add(product.id);
					product.options.forEach((option) => optionIds.add(option.id));
				}
			}
			return { productIds, optionIds };
		});
		setHasDraftChanges(true);
		setSuccess("");
	}

	function toggleOption(product: ProductRecord, optionId: string) {
		setSelection((current) => {
			const productIds = new Set(current.productIds);
			const optionIds = new Set(current.optionIds);
			if (optionIds.has(optionId)) optionIds.delete(optionId);
			else optionIds.add(optionId);
			if (product.options.some((option) => optionIds.has(option.id))) {
				productIds.add(product.id);
			} else {
				productIds.delete(product.id);
			}
			return { productIds, optionIds };
		});
		setHasDraftChanges(true);
		setSuccess("");
	}

	function clearDraftItems() {
		if (published || loading || publishing || removingMenu) return;
		setSelection({ productIds: new Set(), optionIds: new Set() });
		setHasDraftChanges(true);
		setError("");
		setSuccess("");
	}

	async function publishMenu() {
		if (
			!ownerId ||
			selection.productIds.size === 0 ||
			publishing ||
			removingMenu ||
			loading
		) {
			return;
		}
		setPublishing(true);
		setError("");
		setSuccess("");
		try {
			const productIds = [...selection.productIds];
			const optionIds = [...selection.optionIds];
			await publishWebsiteEventMenu(activeEvent, productIds, optionIds);
			setProducts((current) =>
				current.map((product) => ({
					...product,
					websiteEventKeys: selection.productIds.has(product.id)
						? [...new Set([...product.websiteEventKeys, activeEvent])]
						: product.websiteEventKeys.filter((event) => event !== activeEvent),
				})),
			);
			setPublished(true);
			setHasDraftChanges(false);
			setSuccess(
				`${websiteEventLabel(activeEvent)} menu published. It will appear on the website during its scheduled dates.`,
			);
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: "Could not publish the event menu.",
			);
		} finally {
			setPublishing(false);
		}
	}

	async function removePublishedMenu() {
		if (!ownerId || !published || removingMenu || publishing || loading) return;
		setRemovingMenu(true);
		setError("");
		setSuccess("");
		try {
			await unpublishWebsiteEventMenu(activeEvent);
			setProducts((current) =>
				current.map((product) => ({
					...product,
					websiteEventKeys: product.websiteEventKeys.filter(
						(event) => event !== activeEvent,
					),
				})),
			);
			setSelection({ productIds: new Set(), optionIds: new Set() });
			setPublished(false);
			setHasDraftChanges(false);
			setSuccess(
				`${websiteEventLabel(activeEvent)} menu removed from the website.`,
			);
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: "Could not remove the published event menu.",
			);
		} finally {
			setRemovingMenu(false);
		}
	}

	function removeEntryFromMenu() {
		if (!entryToRemove || !published || publishing || removingMenu || loading) {
			return;
		}
		setSelection((current) => {
			const productIds = new Set(current.productIds);
			const optionIds = new Set(current.optionIds);
			for (const product of entryToRemove.products) {
				productIds.delete(product.id);
				product.options.forEach((option) => optionIds.delete(option.id));
			}
			return { productIds, optionIds };
		});
		setHasDraftChanges(true);
		setError("");
		setSuccess("");
		setEntryToRemove(null);
	}

	const eventName = websiteEventLabel(activeEvent);
	const productIndexById = useMemo(
		() => new Map(products.map((product, index) => [product.id, index])),
		[products],
	);

	const months = [
		"Jan",
		"Feb",
		"Mar",
		"Apr",
		"May",
		"Jun",
		"Jul",
		"Aug",
		"Sep",
		"Oct",
		"Nov",
		"Dec",
	];

	const [year, month, day] = eventWindow?.startDate.split("-") ?? ["", "", ""];
	const formattedStartDate =
		year && month && day
			? `${months[parseInt(month, 10) - 1]} ${day}, ${year}`
			: "";
	const [yearEnd, monthEnd, dayEnd] = eventWindow?.endDate.split("-") ?? [
		"",
		"",
		"",
	];
	const formattedEndDate =
		yearEnd && monthEnd && dayEnd
			? `${months[parseInt(monthEnd, 10) - 1]} ${dayEnd}, ${yearEnd}`
			: "";

	const header = (
		<View style={styles.listHeader}>
			{eventWindow ? (
				<Text style={styles.schedule}>
					{formattedStartDate} - {formattedEndDate}
				</Text>
			) : (
				<MessageCard
					title="Dates not set"
					message="Set this event's availability dates in Settings. The menu will stay hidden from the website until a date range is saved."
				/>
			)}
			{error ? (
				<MessageCard title="Event menu" message={error} tone="error" />
			) : null}
			{published ? (
				<MessageCard
					title="Menu Published"
					message={
						hasDraftChanges
							? "The current website menu stays published as-is until you publish these menu updates."
							: success || "This event menu is published."
					}
				>
					<View style={styles.publishedMenuContent}>
						{selectedEntries.length ? (
							<View style={styles.gridRow}>
								{selectedEntries.map((entry) => {
									const product = entry.products[0];
									const selectedCount = entry.products.filter((item) =>
										selection.productIds.has(item.id),
									).length;
									const allSelected = entry.products.every(
										(item) =>
											selection.productIds.has(item.id) &&
											item.options.every((option) =>
												selection.optionIds.has(option.id),
											),
									);
									const selectedOptionCount = product.options.filter((option) =>
										selection.optionIds.has(option.id),
									).length;
									return (
										<View
											key={entry.key}
											style={[
												styles.productTileWrap,
												styles.publishedProductTileWrap,
											]}
										>
											<View
												style={[
													styles.productTile,
													styles.selectedTile,
												]}
											>
												<View style={styles.productTileMain}>
													<View style={styles.avatarWrap}>
														<Avatar
															index={productIndexById.get(product.id) ?? 0}
															name={entry.name}
															size={48}
														/>
													</View>
													<Text numberOfLines={2} style={styles.productName}>
														{entry.name}
													</Text>
													<Text style={styles.productTypeSummary}>
														{entry.isVariantGroup
															? allSelected
																? "All varieties"
																: `${selectedCount} of ${entry.products.length} varieties`
															: product.options.length > 1
																? selectedOptionCount === product.options.length
																	? "All types"
																	: `${selectedOptionCount} of ${product.options.length} types`
																: ""}
													</Text>
												</View>
											</View>
											<Pressable
												accessibilityLabel={`Remove ${entry.name} from the ${eventName} menu`}
												accessibilityRole="button"
												disabled={publishing || removingMenu || loading}
												onPress={() => setEntryToRemove(entry)}
												style={styles.removePublishedItemButton}
											>
												<Text style={styles.removePublishedItemText}>−</Text>
											</Pressable>
										</View>
									);
								})}
							</View>
						) : (
							<Text style={styles.publishedMenuEmpty}>
								No items are selected for the menu update.
							</Text>
						)}
						{removingMenu ? (
							<Text style={styles.removeMenuText}>Removing…</Text>
						) : (
							<NativeConfirmButton
								confirmLabel="Remove published menu"
								label="Remove published"
								message={`This immediately unpublishes the ${eventName} menu and clears all its published items, types, and current draft selections. You can build and publish it again later.`}
								onConfirm={removePublishedMenu}
								title={`Remove the published ${eventName} menu?`}
								tone="delete"
							/>
						)}
					</View>
				</MessageCard>
			) : null}
			{loading ? (
				<ActivityIndicator color={colors.teal} style={styles.loading} />
			) : null}
			{!loading && products.length === 0 ? (
				<MessageCard
					title="No catalog items"
					message="Add items to the catalog before creating this event menu."
				/>
			) : null}
		</View>
	);

	return (
		<SafeAreaView edges={["top", "left", "right"]} style={styles.safeArea}>
			<View style={styles.header}>
				<SheetHeader showSettings={false} title={`${eventName} Event Menu`} />
			</View>
			<FlatList
				contentContainerStyle={styles.content}
				data={rows}
				keyExtractor={(row) => row.key}
				ListHeaderComponent={header}
				renderItem={({ item: row }) => {
					if (row.kind === "section") {
						return (
							<View style={styles.sectionHeading}>
								<View style={styles.sectionHeadingLabel}>
									<Text style={styles.sectionTitle}>{row.title}</Text>
									<Text style={styles.sectionCount}>{row.count}</Text>
								</View>
								{row.key === "selected-heading" && row.count > 0 ? (
									<Pressable
										accessibilityLabel="Clear all selected menu items"
										accessibilityRole="button"
										disabled={loading || publishing || removingMenu}
										onPress={clearDraftItems}
										style={styles.clearItemsButton}
									>
										<Text style={styles.clearItemsText}>Clear items</Text>
									</Pressable>
								) : null}
							</View>
						);
					}
					if (row.kind === "divider") return <View style={styles.divider} />;
					return (
						<View style={styles.gridRow}>
							{row.entries.map((entry) => {
								const isSelected = entry.products.some((product) =>
									selection.productIds.has(product.id),
								);
								const allSelected = entry.products.every(
									(product) =>
										selection.productIds.has(product.id) &&
										product.options.every((option) =>
											selection.optionIds.has(option.id),
										),
								);
								const selectedCount = entry.products.filter((product) =>
									selection.productIds.has(product.id),
								).length;
								const product = entry.products[0];
								const selectionTarget = entry.isVariantGroup
									? "all varieties"
									: product.options.length
										? "all types"
										: entry.name;
								const selectedOptionCount = product.options.filter((option) =>
									selection.optionIds.has(option.id),
								).length;
								return (
									<View
										key={entry.key}
										style={styles.productTileWrap}
									>
										<View
											style={[
												styles.productTile,
												isSelected && styles.selectedTile,
											]}
										>
											<Pressable
												accessibilityLabel={
													entry.isVariantGroup || hasSelectableOptions(product)
														? `Choose varieties and types for ${entry.name}`
														: `${allSelected ? "Remove" : "Add"} ${selectionTarget} ${entry.name} ${allSelected ? "from" : "to"} the ${eventName} menu`
												}
												accessibilityRole="button"
												accessibilityState={{ selected: isSelected }}
												onPress={() => {
													if (
														entry.isVariantGroup ||
														hasSelectableOptions(product)
													) {
														openEntrySheet(entry);
													} else {
														toggleEntry(entry);
													}
												}}
												style={({ pressed }) => [
													styles.productTileMain,
													pressed && styles.pressed,
												]}
											>
												<View style={styles.avatarWrap}>
													<Avatar
														index={productIndexById.get(product.id) ?? 0}
														name={entry.name}
														size={48}
													/>
													{isSelected ? (
														<View style={styles.selectedCheck}>
															<Text style={styles.selectedCheckText}>✓</Text>
														</View>
													) : null}
												</View>
												<Text numberOfLines={2} style={styles.productName}>
													{entry.name}
												</Text>
												<Text style={styles.productTypeSummary}>
													{entry.isVariantGroup
														? allSelected
															? "All varieties"
															: `${selectedCount} of ${entry.products.length} varieties`
														: product.options.length > 1
															? selectedOptionCount === product.options.length
																? "All types"
																: selectedOptionCount
																	? `${selectedOptionCount} of ${product.options.length} types`
																	: ""
															: product.options.length === 1
																? ""
																: isSelected
																	? "Included"
																	: "Not selected"}
												</Text>
											</Pressable>
										</View>
									</View>
								);
							})}
						</View>
					);
				}}
				showsVerticalScrollIndicator={false}
				style={styles.list}
			/>
			{success && !published ? (
				<Animated.View
					pointerEvents="none"
					style={[
						styles.toastPosition,
						{
							opacity: toastOpacity,
							transform: [
								{
									translateY: toastOpacity.interpolate({
										inputRange: [0, 1],
										outputRange: [8, 0],
									}),
								},
							],
						},
					]}
				>
					<Text accessibilityRole="alert" style={styles.toastText}>
						{success}
					</Text>
				</Animated.View>
			) : null}
			<Modal
				animationType="fade"
				onRequestClose={() => setEntryToRemove(null)}
				transparent
				visible={entryToRemove !== null}
			>
				<View style={styles.removeDialogBackdrop}>
					<View style={styles.removeDialog}>
						<Text style={styles.removeDialogTitle}>Remove item from menu?</Text>
						<Text style={styles.removeDialogMessage}>
							Remove {entryToRemove?.name ?? "this item"} from the {eventName} menu?
							The current website menu will stay published as-is until you publish
							the updated menu.
						</Text>
						<View style={styles.removeDialogActions}>
							<Pressable
								accessibilityRole="button"
								onPress={() => setEntryToRemove(null)}
								style={styles.removeDialogCancel}
							>
								<Text style={styles.removeDialogCancelText}>Cancel</Text>
							</Pressable>
							<Pressable
								accessibilityRole="button"
								onPress={removeEntryFromMenu}
								style={styles.removeDialogConfirm}
							>
								<Text style={styles.removeDialogConfirmText}>Remove from menu</Text>
							</Pressable>
						</View>
					</View>
				</View>
			</Modal>
			<Modal
				animationType="none"
				onRequestClose={closeEntrySheet}
				presentationStyle="overFullScreen"
				transparent
				visible={sheetVisible}
			>
				<View style={styles.modalRoot}>
					<Animated.View
						style={[
							StyleSheet.absoluteFill,
							styles.modalBackdrop,
							{ opacity: backdropOpacity },
						]}
					>
						<Pressable
							accessibilityLabel="Close menu item choices"
							accessibilityRole="button"
							onPress={closeEntrySheet}
							style={StyleSheet.absoluteFill}
						/>
					</Animated.View>
					{activeEntry ? (
						<Animated.View
							pointerEvents="box-none"
							style={[
								styles.optionsSheetPosition,
								{ transform: [{ translateY: sheetTranslateY }] },
							]}
						>
							<View
								style={[
									styles.optionsSheet,
									{ paddingBottom: Math.max(insets.bottom, spacing.md) },
								]}
							>
								<View style={styles.sheetHandle} />
								<View style={styles.optionsHeader}>
									<View style={styles.sheetHeading}>
										<Text style={styles.optionsTitle}>
											{activeEntry.isVariantGroup
												? activeEntry.name
												: `Types of ${activeEntry.name}`}
										</Text>
										<Text style={styles.sheetSubtitle}>
											{activeEntry.isVariantGroup
												? "Choose individual varieties or select them all."
												: "Choose individual types or select them all."}
										</Text>
									</View>
									<Pressable
										accessibilityRole="button"
										onPress={() => toggleEntry(activeEntry)}
										style={styles.selectAllButton}
									>
										<Text style={styles.selectAllText}>
											{activeEntry.products.every(
												(product) =>
													selection.productIds.has(product.id) &&
													product.options.every((option) =>
														selection.optionIds.has(option.id),
													),
											)
												? "Deselect all"
												: "Select all"}
										</Text>
									</Pressable>
								</View>
								<ScrollView
									contentContainerStyle={styles.optionsContent}
									showsVerticalScrollIndicator={false}
									style={styles.optionsScroll}
								>
									{activeEntry.products.map((product) => {
										const isProductSelected = selection.productIds.has(
											product.id,
										);
										const selectedOptionCount = product.options.filter(
											(option) => selection.optionIds.has(option.id),
										).length;
										return (
											<View key={product.id}>
												<Pressable
													accessibilityLabel={`${isProductSelected ? "Remove" : "Add"} ${variantLabel(activeEntry, product)} ${isProductSelected ? "from" : "to"} ${activeEntry.name}`}
													accessibilityRole="checkbox"
													accessibilityState={{ checked: isProductSelected }}
													onPress={() => toggleProduct(product)}
													style={({ pressed }) => [
														styles.optionRow,
														isProductSelected && styles.selectedOptionRow,
														pressed && styles.pressed,
													]}
												>
													<Text style={styles.optionName}>
														{variantLabel(activeEntry, product)}
													</Text>
													<Text style={styles.optionCheck}>
														{product.options.length
															? `${selectedOptionCount}/${product.options.length}`
															: isProductSelected
																? "✓"
																: ""}
													</Text>
												</Pressable>
												{hasSelectableOptions(product)
													? product.options.map((option) => {
															const isSelected = selection.optionIds.has(
																option.id,
															);
															return (
																<Pressable
																	accessibilityLabel={`${isSelected ? "Remove" : "Add"} ${option.name} for ${variantLabel(activeEntry, product)}`}
																	accessibilityRole="checkbox"
																	accessibilityState={{ checked: isSelected }}
																	key={option.id}
																	onPress={() =>
																		toggleOption(product, option.id)
																	}
																	style={({ pressed }) => [
																		styles.optionRow,
																		styles.nestedOptionRow,
																		isSelected && styles.selectedOptionRow,
																		pressed && styles.pressed,
																	]}
																>
																	<Text style={styles.optionName}>
																		{option.name}
																	</Text>
																	<Text style={styles.optionCheck}>
																		{isSelected ? "✓" : ""}
																	</Text>
																</Pressable>
															);
														})
													: null}
											</View>
										);
									})}
								</ScrollView>
								<Pressable
									accessibilityRole="button"
									onPress={closeEntrySheet}
									style={({ pressed }) => [
										styles.doneButton,
										pressed && styles.pressed,
									]}
								>
									<Text style={styles.doneButtonText}>Done</Text>
								</Pressable>
							</View>
						</Animated.View>
					) : null}
				</View>
			</Modal>
			<View style={styles.footer}>
				<Text style={styles.footerText}>
					{selection.productIds.size}{" "}
					{selection.productIds.size === 1 ? "item" : "items"} selected
					{selection.optionIds.size
						? ` · ${selection.optionIds.size} types`
						: ""}
				</Text>
				{hasDraftChanges ? (
					<View style={styles.footerActions}>
						<Pressable
							accessibilityLabel="Reset draft to the last saved menu"
							accessibilityRole="button"
							disabled={loading || publishing || removingMenu}
							onPress={() => void load()}
							style={styles.footerAction}
						>
							<Text style={styles.footerActionText}>Reset draft</Text>
						</Pressable>
					</View>
				) : null}
				<NativeButton
					disabled={
						selection.productIds.size === 0 ||
						publishing ||
						removingMenu ||
						loading
					}
					label={
						publishing
							? "Publishing menu…"
							: published && !hasDraftChanges
								? "Publish menu updates"
								: "Publish ready"
					}
					onPress={() => void publishMenu()}
				/>
			</View>
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	safeArea: { flex: 1, backgroundColor: colors.background },
	header: {
		zIndex: 1,
		backgroundColor: colors.background,
		paddingHorizontal: spacing.lg,
		paddingTop: spacing.sm,
	},
	list: { flex: 1 },
	content: {
		paddingHorizontal: spacing.lg,
		paddingTop: spacing.md,
		paddingBottom: spacing.md,
	},
	listHeader: { gap: spacing.md, marginBottom: spacing.md },
	instructions: { color: colors.mutedText, fontSize: 14, lineHeight: 20 },
	schedule: { color: colors.teal, fontSize: 12, fontWeight: "600" },
	publishedMenuContent: { gap: spacing.sm },
	publishedMenuEmpty: {
		color: colors.mutedText,
		fontSize: 13,
		lineHeight: 19,
	},
	toastPosition: {
		position: "absolute",
		left: spacing.lg,
		right: spacing.lg,
		bottom: 112,
		zIndex: 5,
		alignItems: "center",
	},
	toastText: {
		overflow: "hidden",
		borderRadius: 14,
		backgroundColor: colors.espresso,
		color: colors.card,
		fontSize: 13,
		fontWeight: "600",
		lineHeight: 19,
		paddingHorizontal: spacing.md,
		paddingVertical: spacing.sm,
		textAlign: "center",
	},
	loading: { paddingVertical: spacing.md },
	sectionHeading: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: spacing.sm,
		marginBottom: spacing.sm,
		marginTop: spacing.xs,
	},
	sectionHeadingLabel: {
		flexDirection: "row",
		alignItems: "center",
		gap: spacing.sm,
	},
	sectionTitle: { color: colors.espresso, fontSize: 16, fontWeight: "700" },
	sectionCount: {
		color: colors.mutedText,
		fontSize: 12,
		fontWeight: "600",
	},
	clearItemsButton: {
		minHeight: 44,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: 1,
		borderColor: colors.teal,
		borderRadius: 12,
		backgroundColor: colors.cream,
		paddingHorizontal: spacing.md,
	},
	clearItemsText: { color: colors.teal, fontSize: 12, fontWeight: "700" },
	gridRow: {
		flexDirection: "row",
		flexWrap: "wrap",
		justifyContent: "flex-start",
		gap: spacing.sm,
		marginBottom: spacing.sm,
	},
	productTile: {
		width: "100%",
		minHeight: 132,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: 1,
		borderColor: colors.border,
		borderRadius: 16,
		backgroundColor: colors.card,
		padding: spacing.xs,
	},
	productTileWrap: { width: "31%", position: "relative" },
	publishedProductTileWrap: { zIndex: 1 },
	selectedTile: {
		borderColor: colors.teal,
		backgroundColor: colors.cream,
	},
	productTileMain: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		gap: spacing.xs,
		padding: spacing.xs,
	},
	avatarWrap: { position: "relative" },
	selectedCheck: {
		position: "absolute",
		right: -5,
		bottom: -5,
		width: 20,
		height: 20,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: 10,
		backgroundColor: colors.teal,
	},
	selectedCheckText: { color: colors.card, fontSize: 12, fontWeight: "800" },
	removePublishedItemButton: {
		position: "absolute",
		top: -8,
		right: -8,
		zIndex: 2,
		width: 28,
		height: 28,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: 1,
		borderColor: colors.card,
		borderRadius: 14,
		backgroundColor: colors.brick,
	},
	removePublishedItemText: {
		color: colors.card,
		fontSize: 22,
		fontWeight: "700",
		lineHeight: 24,
	},
	removeDialogBackdrop: {
		flex: 1,
		justifyContent: "center",
		padding: spacing.xl,
		backgroundColor: "rgba(34, 24, 18, 0.48)",
	},
	removeDialog: {
		gap: spacing.md,
		borderRadius: 18,
		backgroundColor: colors.card,
		padding: spacing.lg,
	},
	removeDialogTitle: {
		color: colors.espresso,
		fontSize: 18,
		fontWeight: "700",
	},
	removeDialogMessage: {
		color: colors.mutedText,
		fontSize: 14,
		lineHeight: 21,
	},
	removeDialogActions: {
		flexDirection: "row",
		justifyContent: "flex-end",
		alignItems: "center",
		gap: spacing.lg,
		marginTop: spacing.xs,
	},
	removeDialogCancel: { minHeight: 44, justifyContent: "center" },
	removeDialogCancelText: { color: colors.teal, fontSize: 14, fontWeight: "600" },
	removeDialogConfirm: {
		minHeight: 44,
		justifyContent: "center",
		borderRadius: 12,
		backgroundColor: colors.brick,
		paddingHorizontal: spacing.md,
	},
	removeDialogConfirmText: { color: colors.card, fontSize: 13, fontWeight: "700" },
	productName: {
		color: colors.espresso,
		fontSize: 12,
		fontWeight: "600",
		textAlign: "center",
	},
	productTypeSummary: {
		color: colors.mutedText,
		fontSize: 10,
		fontWeight: "600",
		textAlign: "center",
	},
	modalRoot: {
		flex: 1,
		justifyContent: "flex-end",
	},
	optionsSheetPosition: {
		position: "absolute",
		top: 0,
		right: 0,
		bottom: 0,
		left: 0,
		justifyContent: "flex-end",
	},
	modalBackdrop: {
		backgroundColor: "rgba(34, 24, 18, 0.42)",
	},
	optionsSheet: {
		maxHeight: "82%",
		gap: spacing.sm,
		borderTopLeftRadius: 24,
		borderTopRightRadius: 24,
		backgroundColor: colors.background,
		paddingHorizontal: spacing.lg,
		paddingTop: spacing.md,
	},
	optionsHeader: {
		minHeight: 56,
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: spacing.sm,
	},
	sheetHeading: { flex: 1, gap: spacing.xs },
	optionsTitle: {
		color: colors.espresso,
		fontSize: 14,
		fontWeight: "700",
	},
	sheetSubtitle: { color: colors.mutedText, fontSize: 12, lineHeight: 17 },
	sheetHandle: {
		width: 40,
		height: 4,
		alignSelf: "center",
		borderRadius: 2,
		backgroundColor: colors.border,
	},
	optionsScroll: { flexShrink: 1 },
	optionsContent: { gap: spacing.xs, paddingBottom: spacing.md },
	selectAllButton: {
		minHeight: 44,
		justifyContent: "center",
		paddingHorizontal: spacing.sm,
	},
	selectAllText: { color: colors.teal, fontSize: 12, fontWeight: "700" },
	optionRow: {
		minHeight: 44,
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		borderRadius: 10,
		paddingHorizontal: spacing.md,
	},
	nestedOptionRow: { marginLeft: spacing.md },
	selectedOptionRow: { backgroundColor: colors.cream },
	optionName: { color: colors.espresso, fontSize: 13, fontWeight: "600" },
	optionCheck: { color: colors.teal, fontSize: 15, fontWeight: "800" },
	doneButton: {
		minHeight: 48,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: 14,
		backgroundColor: colors.teal,
		marginBottom: spacing.sm,
	},
	doneButtonText: { color: colors.card, fontSize: 14, fontWeight: "700" },
	divider: {
		height: StyleSheet.hairlineWidth,
		backgroundColor: colors.border,
		marginVertical: spacing.md,
	},
	footer: {
		gap: spacing.sm,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: colors.border,
		backgroundColor: colors.background,
		paddingHorizontal: spacing.lg,
		paddingTop: spacing.md,
		paddingBottom: spacing.md,
	},
	footerActions: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: spacing.sm,
	},
	footerAction: {
		minHeight: 44,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: 1,
		borderColor: colors.teal,
		borderRadius: 12,
		backgroundColor: colors.cream,
		paddingHorizontal: spacing.md,
	},
	footerActionText: { color: colors.teal, fontSize: 12, fontWeight: "700" },
	removeMenuText: { color: colors.brick, fontSize: 12, fontWeight: "700" },
	footerText: {
		color: colors.mutedText,
		fontSize: 12,
		fontWeight: "600",
		textAlign: "center",
	},
	pressed: { opacity: 0.75 },
});
