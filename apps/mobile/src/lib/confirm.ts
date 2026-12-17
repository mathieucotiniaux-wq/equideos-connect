import { Alert, Platform } from "react-native";

/** Confirmation d'une action irréversible, sur mobile comme sur le web. */
export function confirmAction(title: string, message: string, confirmLabel = "Confirmer"): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) ?? false);
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: "Annuler", style: "cancel", onPress: () => resolve(false) },
      { text: confirmLabel, style: "destructive", onPress: () => resolve(true) },
    ]),
  );
}
