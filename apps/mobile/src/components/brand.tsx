/**
 * Éléments de marque (charte v1) : icône de l'app, logo Équidéos, pastilles des services,
 * barre du haut avec le lien Équidéos et le partage, en-tête des services.
 */
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { Image, Linking, Platform, Pressable, Share, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Text as SvgText } from "react-native-svg";
import { EQUIDEOS_URL } from "@equideos/shared";
import { BASELINE, colors, font, hexA, radius, services, shadow, type ServiceKey } from "../lib/theme";
import { Icon } from "./icon";
import { Text } from "./text";

/** Icône de l'app : Ē blanc dans une bulle orange. */
export function AppMark({ size = 36 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" accessibilityLabel="Équidéos Connect">
      <Path d="M30 8H90Q112 8 112 30V70Q112 92 90 92H52L30 112V92Q8 92 8 70V30Q8 8 30 8Z" fill={colors.orange} />
      <SvgText x="60" y="72" textAnchor="middle" fontFamily={font("Rubik", 700).fontFamily} fontWeight={Platform.OS === "web" ? "700" : undefined} fontSize="56" fill="#fff">
        Ē
      </SvgText>
    </Svg>
  );
}

/** Logo officiel Équidéos (tracés repris de la charte). */
export function EquideosWordmark({ height = 12, color = colors.ink }: { height?: number; color?: string }) {
  return (
    <Svg height={height} width={(height * 190) / 50} viewBox="0 0 190 50" fill={color} accessibilityLabel="Équidéos">
      {WORDMARK.map((d, i) => (
        <Path key={i} d={d} />
      ))}
    </Svg>
  );
}

/** Logo complet : icône, logo Équidéos et « Connect ». */
export function BrandLockup({ size = 44 }: { size?: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }} accessible accessibilityLabel="Équidéos Connect">
      <AppMark size={size} />
      <View style={{ gap: 4 }}>
        <EquideosWordmark height={size * 0.32} />
        <Text style={[font("Nunito", 800), { fontSize: size * 0.42, lineHeight: size * 0.5, color: colors.ink, letterSpacing: -0.2 }]}>Connect</Text>
      </View>
    </View>
  );
}

/** Tête de cheval (Delapouite, game-icons.net, CC BY 3.0) : picto de Trouver un relais. */
export function HorseHead({ size = 26, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 512 512" fill={color} aria-hidden>
      <Path d="M400 16c-21.335 9.73-58.244 17.34-73.086 48.232-22.36 1.948-72.753 10.673-122.22 40.25-58.098 34.74-116.017 97.417-131.776 213.702l-.48 3.537-2.774 2.25c-30.87 25.002-40.657 38.937-44.416 61.153-3.536 20.9-.72 51.46-.363 101.877H328.36c3.455-16.892 10.44-29.245 12.472-41.568 2.337-14.176.19-29.938-20.812-58.547-43.078-58.683-46.853-129.458-12.916-171.28-8.654-2.765-15.09-6.887-19.458-12.546-6.115-7.924-7.4-17.006-8.57-25.884l17.848-2.352c1.112 8.446 2.38 13.88 4.97 17.237 2.59 3.356 7.31 6.472 19.55 8.46l-.022.128.172-.17 5.998 9.424c19.957 31.358 42.84 51.292 73.332 54.44l6.51.672 1.367 6.4c2.74 12.828 8.626 19.095 15.116 22.238 6.49 3.143 14.225 2.944 20.47.205 9.316-4.086 14.518-11.35 16.7-22.712 2.122-11.05.546-25.834-5.137-42.106-33.538-38.248-44.475-87.277-63.903-128.772-6.055-9.947-12.448-18.518-20.385-24.856C376.808 55.126 386.456 34.852 400 16zM214.068 34.97C179.55 35.06 146.075 43.06 96 58.58c31.146 9.920 70.397 18.9 86.037 39.01 4.463-3.017 8.94-5.88 13.418-8.56 40.51-24.22 80.387-35.286 108.23-40.04-35.854-9.477-63.047-14.094-89.617-14.023zM157.16 96.712c-1.13-.01-2.265-.01-3.402.004-30.353.37-63.1 9.745-96.647 31.283 27.186 3.672 54.67 3.724 72.58 15.398 15.9-17.92 33.144-32.634 50.677-44.668-7.548-1.244-15.292-1.938-23.207-2.017zM368 128a13.214 13.215 0 0 1 13.213 13.215A13.214 13.215 0 0 1 368 154.432a13.214 13.215 0 0 1-13.213-13.217A13.214 13.215 0 0 1 368 128zm-238.906 16.068c-36.395 1.495-68.903 6.53-104.76 24.766 33.236 7.095 50.913 13.507 65.025 33.830 11.522-22.53 25.045-41.93 39.734-58.596zM74.518 201.46C53.530 201.650 36.614 213.140 16 224c27.854 0 46.067 3.862 58.71 12.055 4.330-11.652 9.160-22.615 14.410-32.924-5.120-1.190-9.963-1.710-14.602-1.670zm-.623 36.820c-17.933 5.845-35.452 7.150-54.230 22.284 17.620 4.638 34.790 9.596 41.398 22.034 3.496-15.770 7.814-30.523 12.832-44.320zm370.142 8.570c1.617-.035 3.222.044 4.783.187l-1.640 17.926c-3.928-.360-5.513.416-5.570.465-.058.048-1.035.656-.635 5.886l-17.950 1.372c-.638-8.350 1.297-16.207 6.955-20.997 4.245-3.593 9.206-4.735 14.057-4.840zM52.215 290.723c-10.352.130-23.760 5.646-34.656 12.334 12.173 6.830 12.357 23.472 8.938 37.668 7.300-9.105 16.855-18.323 29.158-28.480 1.016-7.043 2.190-13.900 3.506-20.585-2.082-.670-4.420-.970-6.947-.937z" />
    </Svg>
  );
}

const AMF_LOGO = require("../../assets/brand/adopt-my-foal.png");

/** Picto d'un service, plein, sur une pastille teintée en léger dégradé. */
export function ServiceIcon({ service, size = 48 }: { service: ServiceKey; size?: number }) {
  const s = services[service];
  const glyph = Math.round(size * 0.54);
  return (
    <LinearGradient
      colors={["#FFFFFF", s.soft]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[{ width: size, height: size, borderRadius: size * 0.3, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: hexA(s.color, 0.18) }, shadow.tinted(s.color)]}
    >
      {service === "orders" ? <Icon name="Truck" weight="fill" size={glyph} color={s.text} /> : null}
      {service === "relays" ? <HorseHead size={glyph} color={s.text} /> : null}
      {service === "help" ? <Icon name="Package" weight="fill" size={glyph} color={s.text} /> : null}
      {service === "foals" ? <Image source={AMF_LOGO} accessibilityIgnoresInvertColors style={{ width: size * 0.86, height: size * 0.64 }} resizeMode="contain" /> : null}
    </LinearGradient>
  );
}

/** Lien vers equideos.fr avec le logo officiel (jamais le mot « boutique »). */
export function EquideosLinkButton() {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel="Ouvrir le site Équidéos"
      onPress={() => void Linking.openURL(EQUIDEOS_URL)}
      style={({ pressed }) => [styles.chipButton, pressed && styles.pressed]}
    >
      <EquideosWordmark height={12} />
      <Icon name="ArrowSquareOut" size={15} color={colors.ink} />
    </Pressable>
  );
}

const SHARE_TEXT = `Rejoignez-moi sur Équidéos Connect. ${BASELINE}`;

/** Partage de l'app ; sur un ordinateur sans partage natif, le lien est copié. */
export async function shareApp(): Promise<"shared" | "copied" | "none"> {
  if (Platform.OS === "web" && typeof navigator !== "undefined") {
    const url = typeof window !== "undefined" ? window.location.origin : "";
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Équidéos Connect", text: SHARE_TEXT, url });
        return "shared";
      } catch {
        return "none";
      }
    }
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(`${SHARE_TEXT} ${url}`);
      return "copied";
    }
    return "none";
  }
  await Share.share({ message: SHARE_TEXT });
  return "shared";
}

export function ShareButton({ withLabel }: { withLabel?: boolean }) {
  const [copied, setCopied] = useState(false);
  const onPress = async () => {
    if ((await shareApp()) === "copied") {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Partager l'application à un ami"
      onPress={() => void onPress()}
      style={({ pressed }) => [withLabel ? styles.chipButton : styles.iconButton, pressed && styles.pressed]}
    >
      <Icon name={copied ? "Check" : "ShareNetwork"} size={20} color={copied ? colors.green : colors.ink} />
      {withLabel || copied ? <Text style={[font("Nunito", 800), { fontSize: 13, color: copied ? colors.green : colors.ink }]}>{copied ? "Lien copié" : "Partager l'app"}</Text> : null}
    </Pressable>
  );
}

/** Barre du haut des écrans principaux : icône de l'app et titre, puis lien Équidéos, partage et notifications. */
export function BrandBar({ title }: { title?: string }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + 10 }]}>
      <View style={styles.barInner}>
        <AppMark size={36} />
        {title ? (
          <Text style={[font("Rubik", 600), styles.barTitle]} numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        <EquideosLinkButton />
        <ShareButton />
        <Pressable accessibilityRole="button" accessibilityLabel="Mes notifications" onPress={() => router.push("/notifications")} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
          <Icon name="Bell" size={21} color={colors.ink} />
        </Pressable>
      </View>
    </View>
  );
}

/** En-tête d'un service : pastille, nom, phrase d'explication et actions, sur un fond teinté en dégradé. */
export function ServiceHero({ service, text, children }: { service: ServiceKey; text: string; children?: ReactNode }) {
  const s = services[service];
  return (
    <LinearGradient colors={[s.soft, "#FFFFFF"]} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 1 }} style={[styles.hero, { borderColor: hexA(s.color, 0.22) }, shadow.card]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <ServiceIcon service={service} size={56} />
        <Text style={[font("Rubik", 600), { fontSize: 22, color: colors.ink, flex: 1, letterSpacing: -0.2 }]} accessibilityRole="header">
          {s.label}
        </Text>
      </View>
      <Text style={{ fontSize: 15, lineHeight: 22, color: colors.ink }}>{text}</Text>
      {children ? <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>{children}</View> : null}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: hexA(colors.background, 0.96), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  barInner: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 10, width: "100%", maxWidth: 720, alignSelf: "center" },
  barTitle: { flex: 1, fontSize: 20, color: colors.ink, marginLeft: 4, letterSpacing: -0.2 },
  chipButton: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, borderRadius: radius.button, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, ...shadow.card },
  iconButton: { minWidth: 44, minHeight: 44, flexDirection: "row", gap: 6, paddingHorizontal: 11, alignItems: "center", justifyContent: "center", borderRadius: radius.button, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, ...shadow.card },
  pressed: { opacity: 0.75, transform: [{ scale: 0.97 }] },
  hero: { borderRadius: radius.card, borderWidth: 1, padding: 18, gap: 14 },
});

const WORDMARK = [
  "M19.9171 9.96466V15.8538H7.1877V24.2395H19.1672V30.1286H7.1877V39.7122H20.417V45.6014H0V9.96466H19.9171Z",
  "M44.3762 50L40.1331 45.6075C39.4838 45.8575 38.734 46.0556 37.9353 46.1562C37.1855 46.2568 36.3381 46.3056 35.3901 46.3056C24.6085 46.3056 23.2612 38.6179 23.2612 27.7876C23.2612 16.9542 24.6085 9.26968 35.3901 9.26968C46.1716 9.26968 47.5189 16.9573 47.5189 27.7876C47.5189 33.8261 47.1196 38.8679 44.7725 42.2636L48.6163 46.1562L44.3762 50ZM35.3901 41.0139C39.6332 41.0139 40.3312 37.3712 40.3312 27.7846C40.3312 18.2497 39.6332 14.5553 35.3901 14.5553C31.1469 14.5553 30.4489 18.2497 30.4489 27.7846C30.4489 37.3712 31.1469 41.0139 35.3901 41.0139Z",
  "M57.5049 9.96466V34.8229C57.5049 38.368 58.3523 41.0138 61.6992 41.0138C65.0462 41.0138 65.8936 38.368 65.8936 34.8229V9.96466H73.0813V34.8229C73.0813 43.9066 67.5396 46.3055 61.6992 46.3055C55.8588 46.3055 50.3172 44.3577 50.3172 34.8229V9.96466H57.5049Z",
  "M77.0224 45.6075V9.96466H84.2101V45.6045H77.0224V45.6075Z",
  "M88.9501 9.96466H100.732C110.714 9.96466 112.513 16.8049 112.513 27.2846C112.513 39.9134 109.818 45.6045 100.283 45.6045H88.9501V9.96466ZM96.1379 40.3158H99.3324C104.325 40.3158 105.322 37.17 105.322 27.4858C105.322 19.3989 104.673 15.2564 99.183 15.2564H96.1379V40.3158Z",
  "M136.222 9.96466V15.8538H123.493V24.2395H135.472V30.1286H123.493V39.7122H136.722V45.6014H116.305V9.96466H136.222Z",
  "M151.698 9.2666C162.479 9.2666 163.826 16.9542 163.826 27.7845C163.826 38.6179 162.479 46.3025 151.698 46.3025C140.916 46.3025 139.569 38.6149 139.569 27.7845C139.566 16.9542 140.913 9.2666 151.698 9.2666ZM151.698 41.0138C155.941 41.0138 156.639 37.3712 156.639 27.7845C156.639 18.2497 155.941 14.5553 151.698 14.5553C147.454 14.5553 146.756 18.2497 146.756 27.7845C146.753 37.3712 147.454 41.0138 151.698 41.0138Z",
  "M172.911 34.4754V35.524C172.911 38.8679 173.859 41.0138 177.654 41.0138C179.851 41.0138 181.946 39.6147 181.946 36.6213C181.946 33.378 180.3 32.1801 175.557 30.531C169.167 28.3332 166.223 25.6904 166.223 19.7494C166.223 12.8117 170.466 9.2666 177.254 9.2666C183.643 9.2666 188.286 12.013 188.286 18.8502V19.847H181.397C181.397 16.5031 180.248 14.5553 177.504 14.5553C174.261 14.5553 173.411 16.6006 173.411 18.6978C173.411 20.8956 174.06 22.2429 177.105 23.5384L182.647 25.9343C188.039 28.2814 189.435 31.0248 189.435 35.3685C189.435 42.9068 184.841 46.2994 177.056 46.2994C168.921 46.2994 165.726 42.5044 165.726 35.9172V34.4693H172.911V34.4754Z",
  "M135.899 0H116.195V5.66055H135.899V0Z",
  "M19.9629 0H0.259151V5.66055H19.9629V0Z",
];
