"use client";

import { createContext, useContext } from "react";

// The profile a page shows (E24-1): its sections add, order and save to that
// profile's lists, whatever another tab has open.

const ProfileIdContext = createContext("");

export const ProfileIdProvider = ProfileIdContext;

/** The id of the profile on screen. */
export const useProfileId = () => useContext(ProfileIdContext);

// The entry a link asked for with `?entry=` (E36-11), such as "Edit in profile" on the Base
// resume: its card starts open, in view.
const AskedEntryContext = createContext<string | null>(null);

export const AskedEntryProvider = AskedEntryContext;

/** The id of the entry to open, or null. */
export const useAskedEntry = () => useContext(AskedEntryContext);
