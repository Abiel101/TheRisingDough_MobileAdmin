import { Pressable } from "@/components/ui/pressable";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "@/auth/auth-context";
import { AddFab, Avatar, SearchField } from "@/components/ui/design";
import {
	KeyboardAvoider,
	keyboardScrollProps,
} from "@/components/ui/keyboard-avoider";
import { MessageCard, ScreenHeader } from "@/components/ui/screen-primitives";
import {
	DEFAULT_CATALOG_PROMOTION,
	getCatalogUnitPriceCents,
	type CatalogPromotion,
} from "@/domain/catalog-pricing";
import {
	getCatalogPromotion,
	getActiveWebsiteEvent,
	getWebsiteEventWindow,
	listProducts,
	productPriceRange,
	updateProductWebsiteEvents,
	type ProductRecord,
} from "@/lib/workspace";
import { websiteEventLabel, type WebsiteEvent } from "@/domain/website-events";
import { colors, spacing } from "@/theme/tokens";

function formatCurrency(value: number) {
	return new Intl.NumberFormat(undefined, {
		style: "currency",
		currency: "USD",
	}).format(value);
}

function formatPrice(product: ProductRecord, promotion: CatalogPromotion) {
	const { min, max } = productPriceRange(product);
	const discountedMin =
		getCatalogUnitPriceCents(min, product.discount, promotion) / 100;
	const discountedMax =
		getCatalogUnitPriceCents(max, product.discount, promotion) / 100;
	return discountedMin === discountedMax
		? formatCurrency(discountedMin)
		: `${formatCurrency(discountedMin)} – ${formatCurrency(discountedMax)}`;
}

export default function CatalogScreen() {
	const { session } = useAuth();
	const ownerId = session?.user.id;
	const [products, setProducts] = useState<ProductRecord[]>([]);
	const [promotion, setPromotion] = useState<CatalogPromotion | null>(null);
	const [activeEvent, setActiveEvent] = useState<WebsiteEvent>("christmas");
	const [eventWindow, setEventWindow] = useState<{ startDate: string; endDate: string } | null>(null);
	const [savingProductId, setSavingProductId] = useState<string | null>(null);
	const [search, setSearch] = useState("");
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	const load = useCallback(async () => {
		if (!ownerId) {
			setLoading(false);
			return;
		}
		try {
			const [nextProducts, nextPromotion, nextEvent] = await Promise.all([
				listProducts(),
				getCatalogPromotion(),
				getActiveWebsiteEvent(ownerId),
			]);
			const nextWindow = await getWebsiteEventWindow(ownerId, nextEvent);
			setProducts(nextProducts);
			setPromotion(nextPromotion);
			setActiveEvent(nextEvent);
			setEventWindow(nextWindow);
			setError("");
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : "Could not load the catalog.",
			);
		} finally {
			setLoading(false);
		}
	}, [ownerId]);

	const toggleWebsiteEvent = useCallback(
		async (product: ProductRecord) => {
			if (savingProductId) return;
			const included = product.websiteEventKeys.includes(activeEvent);
			const nextEventKeys = included
				? product.websiteEventKeys.filter((event) => event !== activeEvent)
				: [...product.websiteEventKeys, activeEvent];
			setSavingProductId(product.id);
			setError("");
			try {
				await updateProductWebsiteEvents(product.id, nextEventKeys);
				setProducts((current) =>
					current.map((item) =>
						item.id === product.id
							? { ...item, websiteEventKeys: nextEventKeys }
							: item,
					),
				);
			} catch (cause) {
				setError(
					cause instanceof Error
						? cause.message
						: "Could not update website event availability.",
				);
			} finally {
				setSavingProductId(null);
			}
		},
		[activeEvent, savingProductId],
	);

	useFocusEffect(
		useCallback(() => {
			void Promise.resolve().then(load);
		}, [load]),
	);

	const query = search.trim().toLocaleLowerCase();
	const visibleProducts = query
		? products.filter((product) =>
				[product.name, ...product.options.map((option) => option.name)].some(
					(value) => value.toLocaleLowerCase().includes(query),
				),
			)
		: products;
	const eventName = websiteEventLabel(activeEvent);

	const header = (
		<View style={styles.listHeader}>
			<ScreenHeader
				title="Item catalog"
				subtitle="Browse products, packs, and discounts."
			/>
			<Pressable
				accessibilityRole="button"
				onPress={() => router.push("/catalog/discounts")}
				style={styles.promotionButton}
			>
				<View style={styles.productCopy}>
					<Text style={styles.promotionTitle}>
						{promotion?.isActive ? promotion.name : "Catalog settings"}
					</Text>
					<Text style={styles.promotionCopy}>
						{promotion?.isActive
							? `${promotion.discountPercent}% promotion active · Tap to manage`
							: "Item discounts and holiday promotions"}
					</Text>
				</View>
				<Text style={styles.chevron}>›</Text>
			</Pressable>
			<View style={styles.eventBanner}>
				<Text style={styles.eventTitle}>Website event: {eventName}</Text>
				<Text style={styles.eventMessage}>
					{eventWindow
						? `Selected items are available from ${eventWindow.startDate} through ${eventWindow.endDate}.`
						: "Set this event's dates in Settings before selected items can appear on the website."}
				</Text>
			</View>
			<SearchField
				accessibilityLabel="Search catalog items"
				onChangeText={setSearch}
				placeholder="Search catalog"
				value={search}
			/>
			{error ? (
				<MessageCard title="Catalog" message={error} tone="error" />
			) : null}
			{!loading && !error && visibleProducts.length === 0 ? (
				<MessageCard
					title={
						products.length ? "No matching items" : "Your catalog is empty"
					}
					message={
						products.length
							? "Try another search."
							: "Add the products you currently offer."
					}
				/>
			) : null}
		</View>
	);

	return (
		<SafeAreaView edges={["top", "left", "right"]} style={styles.safeArea}>
			<KeyboardAvoider>
				<FlatList
					{...keyboardScrollProps}
					contentContainerStyle={styles.content}
					data={error && products.length === 0 ? [] : visibleProducts}
					keyExtractor={(product) => product.id}
					ListHeaderComponent={header}
					refreshControl={
						<RefreshControl
							refreshing={loading}
							onRefresh={() => {
								setLoading(true);
								void load();
							}}
							tintColor={colors.teal}
						/>
					}
					renderItem={({ item, index }) => {
						const original = formatPrice(item, DEFAULT_CATALOG_PROMOTION);
						const current = formatPrice(
							item,
							promotion ?? DEFAULT_CATALOG_PROMOTION,
						);
						const isDiscounted = current !== original;
						return (
							<View style={styles.productCard}>
								<Pressable
									accessibilityLabel={`View ${item.name} catalog details, ${current}${isDiscounted ? ", discounted" : ""}${item.options.length ? `, options: ${item.options.map((option) => option.name).join(", ")}` : ""}`}
									accessibilityRole="button"
									onPress={() =>
										router.push({
											pathname: "/catalog/[id]",
											params: { id: item.id },
										})
									}
									style={({ pressed }) => [
										styles.productDetails,
										pressed && styles.pressed,
									]}
								>
									<Avatar index={index} name={item.name} />
									<View style={styles.productCopy}>
										<View style={styles.nameRow}>
											<Text numberOfLines={2} style={styles.productName}>
												{item.name}
											</Text>
											{isDiscounted ? (
												<View
													accessibilityLabel="Discounted"
													style={styles.discountDot}
												/>
											) : null}
										</View>
										<View style={styles.priceRow}>
											<Text
												style={[
													styles.productPrice,
													isDiscounted && styles.salePrice,
												]}
											>
												{current}
											</Text>
											{item.discount ? (
												<Text style={styles.productMeta}>
													{item.discount.type === "percent"
														? `${item.discount.value}% item discount`
														: `$${item.discount.value.toFixed(2)} item discount`}
												</Text>
											) : null}
										</View>
										{item.options.length ? (
											<Text numberOfLines={2} style={styles.optionSummary}>
												{item.options.map((option) => option.name).join(" · ")}
											</Text>
										) : null}
										{item.pricingOptions.length ? (
											<Text style={styles.productMeta}>
												{item.pricingOptions.length} pack{" "}
												{item.pricingOptions.length === 1 ? "option" : "options"}
											</Text>
										) : null}
									</View>
									<Text style={styles.chevron}>›</Text>
								</Pressable>
								<View style={styles.eventToggle}>
									<Text style={styles.eventToggleLabel}>{eventName}</Text>
									<Pressable
										accessibilityLabel={`${item.websiteEventKeys.includes(activeEvent) ? "Remove" : "Include"} ${item.name} ${item.websiteEventKeys.includes(activeEvent) ? "from" : "in"} the ${eventName} website event`}
										accessibilityRole="switch"
										accessibilityState={{
											checked: item.websiteEventKeys.includes(activeEvent),
											disabled: savingProductId !== null,
										}}
										disabled={savingProductId !== null}
										onPress={() => void toggleWebsiteEvent(item)}
										style={styles.switchButton}
									>
										<View
											style={[
												styles.switchTrack,
												item.websiteEventKeys.includes(activeEvent) &&
													styles.switchTrackOn,
											]}
										>
											<View
												style={[
													styles.switchThumb,
													item.websiteEventKeys.includes(activeEvent) &&
														styles.switchThumbOn,
												]}
											/>
										</View>
									</Pressable>
									<Text style={styles.eventToggleState}>
										{item.websiteEventKeys.includes(activeEvent)
											? "Included"
											: "Off"}
									</Text>
								</View>
							</View>
						);
					}}
					showsVerticalScrollIndicator={false}
					style={styles.list}
				/>
			</KeyboardAvoider>
			<AddFab label="Add item" onPress={() => router.push("/catalog/new")} />
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	safeArea: { flex: 1, backgroundColor: colors.background },
	list: { flex: 1, backgroundColor: colors.background },
	content: {
		flexGrow: 1,
		paddingHorizontal: spacing.lg,
		paddingTop: spacing.lg,
		paddingBottom: 110,
		gap: spacing.sm,
	},
	listHeader: { gap: spacing.md, marginBottom: spacing.xs },
	productCard: {
		flexDirection: "row",
		alignItems: "center",
		gap: spacing.sm,
		borderRadius: 18,
		backgroundColor: colors.card,
		padding: spacing.md,
	},
	productDetails: {
		flex: 1,
		minWidth: 0,
		flexDirection: "row",
		alignItems: "center",
		gap: spacing.md,
	},
	pressed: { opacity: 0.76 },
	productCopy: { flex: 1, minWidth: 0, gap: 3 },
	nameRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
	productName: {
		flexShrink: 1,
		color: colors.espresso,
		fontSize: 14,
		fontWeight: "700",
	},
	discountDot: {
		width: 8,
		height: 8,
		borderRadius: 4,
		backgroundColor: colors.sale,
	},
	productPrice: { color: colors.mutedText, fontSize: 12 },
	priceRow: {
		flexDirection: "row",
		alignItems: "baseline",
		flexWrap: "wrap",
		gap: spacing.xs,
	},
	struckPrice: {
		color: colors.mutedText,
		fontSize: 12,
		textDecorationLine: "line-through",
	},
	salePrice: { color: colors.sale, fontWeight: "700" },
	productMeta: { color: colors.teal, fontSize: 11, fontWeight: "600" },
	promotionButton: {
		flexDirection: "row",
		alignItems: "center",
		gap: spacing.md,
		borderRadius: 16,
		borderWidth: 1,
		borderColor: colors.teal,
		backgroundColor: colors.card,
		padding: spacing.md,
	},
	promotionTitle: { color: colors.espresso, fontSize: 14, fontWeight: "700" },
	promotionCopy: { color: colors.mutedText, fontSize: 12, lineHeight: 17 },
	optionSummary: { color: colors.mutedText, fontSize: 12, lineHeight: 16 },
	chevron: { color: colors.teal, fontSize: 25, lineHeight: 26 },
	eventBanner: {
		gap: spacing.xs,
		borderRadius: 14,
		backgroundColor: colors.card,
		padding: spacing.md,
	},
	eventTitle: { color: colors.espresso, fontSize: 14, fontWeight: "700" },
	eventMessage: { color: colors.mutedText, fontSize: 12, lineHeight: 17 },
	eventToggle: {
		alignItems: "center",
		gap: 5,
	},
	eventToggleLabel: {
		maxWidth: 76,
		color: colors.mutedText,
		fontSize: 10,
		fontWeight: "600",
		textAlign: "center",
	},
	switchButton: {
		minWidth: 48,
		minHeight: 44,
		alignItems: "center",
		justifyContent: "center",
	},
	switchTrack: {
		width: 42,
		height: 24,
		justifyContent: "center",
		borderRadius: 12,
		backgroundColor: colors.border,
		padding: 3,
	},
	switchTrackOn: { backgroundColor: colors.teal },
	switchThumb: {
		width: 18,
		height: 18,
		borderRadius: 9,
		backgroundColor: colors.card,
	},
	switchThumbOn: { alignSelf: "flex-end" },
	eventToggleState: {
		color: colors.mutedText,
		fontSize: 10,
		fontWeight: "600",
	},
});
