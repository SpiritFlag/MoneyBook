"use client";

import { createContext, useContext } from "react";

export const BookAccountContext = createContext<string | null>(null);

export function useBookAccount() {
  return useContext(BookAccountContext);
}
