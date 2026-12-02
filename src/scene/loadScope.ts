/**
 * The place a component's loads belong to (nov29 #94): provided by each <LocaleGate>, read by everything
 * that registers a load inside it (builds, surrounds, staged reveals, …) so that place's readiness, and
 * the scroll gate in front of it, waits only on its own work (journey.ts registerLoad / isScopeReady).
 * Outside any locale (the desk globe, shared textures): null, counted for every place.
 */
import { createContext, useContext } from "react";
import type { LoadScope } from "../journey";

export const LoadScopeContext = createContext<LoadScope>(null);
export const useLoadScope = () => useContext(LoadScopeContext);
