import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";

import { useAuth } from "@/auth/auth-context";
import { NativeButton } from "@/components/ui/native-button";
import { NativeDatePickerField } from "@/components/ui/native-date-picker-field";
import { Pressable } from "@/components/ui/pressable";
import { AppScreen, ContentCard, MessageCard, SheetHeader } from "@/components/ui/screen-primitives";
import {
	getActiveWebsiteEvent,
	getWebsiteEventWindow,
	saveActiveWebsiteEvent,
	saveWebsiteEventWindow,
} from "@/lib/workspace";
import { WEBSITE_EVENTS, websiteEventLabel, type WebsiteEvent } from "@/domain/website-events";
import { colors, spacing } from "@/theme/tokens";

function metadataText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function todayDateKey() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

export default function SettingsScreen() {
  const { session, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const [activeEvent, setActiveEvent] = useState<WebsiteEvent>("christmas");
  const [eventWindow, setEventWindow] = useState({ startDate: todayDateKey(), endDate: todayDateKey() });
  const [windowConfigured, setWindowConfigured] = useState(false);
  const [eventPickerOpen, setEventPickerOpen] = useState(false);
  const [loadingEvent, setLoadingEvent] = useState(true);
  const [savingEvent, setSavingEvent] = useState(false);
  const [savingWindow, setSavingWindow] = useState(false);
  const [success, setSuccess] = useState("");
  const user = session?.user;
  const metadata = user?.user_metadata ?? {};
  const fullName = metadataText(metadata.full_name) || metadataText(metadata.name);
  const nameParts = fullName.split(/\s+/).filter(Boolean);
  const firstName = metadataText(metadata.first_name) || metadataText(metadata.given_name) || nameParts[0] || "Not provided";
  const lastName = metadataText(metadata.last_name) || metadataText(metadata.family_name) || nameParts.slice(1).join(" ") || "Not provided";

  const loadEventSettings = useCallback(async () => {
    if (!user) return;
    setLoadingEvent(true);
    try {
      const event = await getActiveWebsiteEvent(user.id);
      const window = await getWebsiteEventWindow(user.id, event);
      setActiveEvent(event);
      setEventWindow(window ?? { startDate: todayDateKey(), endDate: todayDateKey() });
      setWindowConfigured(Boolean(window));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load event settings.");
    } finally {
      setLoadingEvent(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void loadEventSettings();
    }, [loadEventSettings]),
  );

  async function chooseEvent(event: WebsiteEvent) {
    if (!user?.id || savingEvent || event === activeEvent) {
      setEventPickerOpen(false);
      return;
    }
    setSavingEvent(true);
    setError("");
    setSuccess("");
    try {
      await saveActiveWebsiteEvent(user.id, event);
      setActiveEvent(event);
      setEventWindow({ startDate: todayDateKey(), endDate: todayDateKey() });
      setWindowConfigured(false);
      const window = await getWebsiteEventWindow(user.id, event);
      setEventWindow(window ?? { startDate: todayDateKey(), endDate: todayDateKey() });
      setWindowConfigured(Boolean(window));
      setEventPickerOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change the active event.");
    } finally {
      setSavingEvent(false);
    }
  }

  async function saveEventDates() {
    if (!user?.id || savingEvent || savingWindow) return;
    setSavingWindow(true);
    setError("");
    setSuccess("");
    try {
      await saveWebsiteEventWindow(user.id, activeEvent, eventWindow);
      setWindowConfigured(true);
      setSuccess(`${websiteEventLabel(activeEvent)} website dates saved.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save event dates.");
    } finally {
      setSavingWindow(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    setError("");
    try {
      await signOut();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out.");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <AppScreen header={<SheetHeader showSettings={false} title="Settings" subtitle="Your account and session." />}>
      {error ? <MessageCard title="Settings" message={error} tone="error" /> : null}
      <ContentCard style={styles.eventCard}>
        <Text style={styles.sectionTitle}>Website event</Text>
        <Text style={styles.eventDescription}>
          Choose which holiday menu to finalize. Each event keeps its own item selections and dates.
        </Text>
        <Pressable
          accessibilityLabel={`Active website event: ${websiteEventLabel(activeEvent)}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: eventPickerOpen }}
          disabled={loadingEvent || savingEvent || savingWindow}
          onPress={() => setEventPickerOpen((open) => !open)}
          style={({ pressed }) => [styles.eventSelector, pressed && styles.pressed]}
        >
          <View>
            <Text style={styles.label}>Active event</Text>
            <Text style={styles.eventValue}>
              {savingEvent ? "Saving…" : websiteEventLabel(activeEvent)}
            </Text>
          </View>
          <Text style={styles.chevron}>{eventPickerOpen ? "⌃" : "⌄"}</Text>
        </Pressable>
        {eventPickerOpen
          ? WEBSITE_EVENTS.map((event) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: activeEvent === event.key }}
                key={event.key}
                onPress={() => void chooseEvent(event.key)}
                style={({ pressed }) => [
                  styles.eventOption,
                  activeEvent === event.key && styles.selectedEventOption,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.eventOptionText}>{event.label}</Text>
                {activeEvent === event.key ? <Text style={styles.selectedMark}>✓</Text> : null}
              </Pressable>
            ))
          : null}
        <Text style={styles.sectionTitle}>Website availability dates</Text>
        <Text style={styles.eventDescription}>
          Items included for this event appear on the website only from the start date through the end date.
          {windowConfigured ? "" : " Save a date range to make event items available."}
        </Text>
        <NativeDatePickerField
          label="Available from"
          onChange={(startDate) => setEventWindow((current) => ({ ...current, startDate }))}
          value={eventWindow.startDate}
        />
        <NativeDatePickerField
          label="Available through"
          onChange={(endDate) => setEventWindow((current) => ({ ...current, endDate }))}
          value={eventWindow.endDate}
        />
        <NativeButton
          disabled={loadingEvent || savingEvent || savingWindow}
          label={`Choose ${websiteEventLabel(activeEvent)} menu items`}
          onPress={() => router.push("/catalog/event-menu")}
          variant="outlined"
        />
        <NativeButton
          disabled={loadingEvent || savingEvent || savingWindow}
          label={savingWindow ? "Saving dates…" : "Save event dates"}
          onPress={() => void saveEventDates()}
        />
        {success ? <Text accessibilityRole="alert" style={styles.success}>{success}</Text> : null}
      </ContentCard>
      <ContentCard style={styles.profileCard}>
        <Text style={styles.sectionTitle}>Account information</Text>
        <ProfileRow label="First name" value={firstName} />
        <ProfileRow label="Last name" value={lastName} />
        <ProfileRow label="Email" value={user?.email || "Not provided"} />
      </ContentCard>
      <NativeButton
        disabled={signingOut}
        label={signingOut ? "Signing out…" : "Sign out"}
        onPress={handleSignOut}
        variant="outlined"
      />
    </AppScreen>
  );
}

function ProfileRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.profileRow}>
      <Text style={styles.label}>{label}</Text>
      <Text selectable style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  eventCard: {
    gap: spacing.md,
    padding: spacing.md,
  },
  profileCard: {
    gap: spacing.md,
    padding: spacing.md,
  },
  sectionTitle: {
    color: colors.espresso,
    fontSize: 16,
    fontWeight: "700",
  },
  profileRow: {
    gap: spacing.xs,
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm,
  },
  label: {
    color: colors.mutedText,
    fontSize: 12,
  },
  value: {
    color: colors.espresso,
    fontSize: 15,
    fontWeight: "600",
  },
  eventDescription: {
    color: colors.mutedText,
    fontSize: 13,
    lineHeight: 19,
  },
  eventSelector: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    backgroundColor: colors.card,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  eventValue: {
    color: colors.espresso,
    fontSize: 15,
    fontWeight: "700",
  },
  eventOption: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    borderRadius: 10,
  },
  selectedEventOption: {
    backgroundColor: colors.cream,
  },
  eventOptionText: {
    color: colors.espresso,
    fontSize: 14,
    fontWeight: "600",
  },
  selectedMark: {
    color: colors.teal,
    fontSize: 16,
    fontWeight: "800",
  },
  chevron: {
    color: colors.teal,
    fontSize: 20,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.72,
  },
  success: {
    color: colors.teal,
    fontSize: 13,
    fontWeight: "600",
  },
});
