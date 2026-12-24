import { useQuery } from "@tanstack/react-query"
import { useAuthStore } from "@/store/auth-store"

/**
 * Whether the signed-in user is a site-wide admin. Asks the backend, because
 * the auth store's role is only the login tab they used (teacher or student).
 * False until known.
 */
export function useIsSiteAdmin(): boolean {
  const uid = useAuthStore(state => state.user?.uid)
  const { data } = useQuery({
    queryKey: ["is-site-admin", uid],
    enabled: !!uid,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const response = await fetch(`${import.meta.env.VITE_BASE_URL}/users/me`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("firebase-auth-token")}` },
      })
      if (!response.ok) throw new Error(`Failed to load the current user: ${response.status}`)
      const me = await response.json()
      // Older accounts can hold a list, or another case.
      return [me.roles].flat().some(role => String(role).toLowerCase() === "admin")
    },
  })
  return data ?? false
}
