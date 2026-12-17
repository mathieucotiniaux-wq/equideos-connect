/**
 * Notifications push (iOS, Android). L'app demande l'autorisation une fois connecté, puis envoie le jeton
 * de l'appareil à l'API (rattaché à la session : se déconnecter coupe les push de cet appareil).
 * Le jeton Expo exige l'identifiant du projet EAS (app.json, extra.eas.projectId) : tant qu'il n'existe pas
 * (aucun compte Expo créé pour l'instant), l'enregistrement est simplement sauté.
 */
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";
import { api } from "./api";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function register(): Promise<string | null> {
  if (!Device.isDevice) return null; // simulateur : pas de push
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  if (!projectId) return null;
  if (Platform.OS === "android")
    await Notifications.setNotificationChannelAsync("default", { name: "Équidéos Connect", importance: Notifications.AndroidImportance.DEFAULT });
  const current = await Notifications.getPermissionsAsync();
  const granted = current.granted || (current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
  if (!granted) return null;
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

/** À monter une fois le membre connecté et validé. */
export function usePushNotifications(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    void register()
      .then((token) => (token ? api("/v1/me/push-token", { method: "PUT", body: { token } }) : undefined))
      .catch(() => undefined); // l'app reste utilisable sans push

    const open = (r: Notifications.NotificationResponse | null) => {
      const path = (r?.notification.request.content.data as { path?: string } | undefined)?.path;
      if (path && path.startsWith("/")) router.push(path as never);
    };
    void Notifications.getLastNotificationResponseAsync().then(open);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [enabled]);
}
