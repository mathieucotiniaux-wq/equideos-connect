import { Linking, View } from "react-native";
import { Text } from "./text";
import { colors, fonts, space } from "../lib/theme";

/**
 * Rendu simple du Markdown des textes juridiques : titres ##, paragraphes, listes à puces, tableaux,
 * gras **…** et liens [texte](url). Suffisant pour les CGU et la politique de confidentialité.
 */
export function Markdown({ source }: { source: string }) {
  const blocks = source.replace(/\r/g, "").split(/\n{2,}/);
  return (
    <View style={{ gap: space(1.5) }}>
      {blocks.map((b, i) => {
        const block = b.trim();
        if (!block) return null;
        if (block.startsWith("## ")) return <Text key={i} accessibilityRole="header" style={{ fontSize: fonts.body + 2, fontWeight: "700", color: colors.ink, marginTop: space(1) }}>{block.slice(3)}</Text>;
        if (block.startsWith("|")) return <Table key={i} source={block} />;
        if (/^[-*] /.test(block))
          return (
            <View key={i} style={{ gap: 4 }}>
              {block.split("\n").map((l, j) => (
                <View key={j} style={{ flexDirection: "row", gap: 8 }}>
                  <Text style={{ color: colors.ink }}>•</Text>
                  <Text style={{ flex: 1, color: colors.ink, fontSize: fonts.small + 1, lineHeight: 21 }}>
                    <Inline text={l.replace(/^[-*] /, "")} />
                  </Text>
                </View>
              ))}
            </View>
          );
        return (
          <Text key={i} style={{ color: colors.ink, fontSize: fonts.small + 1, lineHeight: 21 }}>
            <Inline text={block.replace(/\n/g, " ")} />
          </Text>
        );
      })}
    </View>
  );
}

/** Un tableau se lit mal sur téléphone : chaque ligne devient une carte « en-tête : valeur ». */
function Table({ source }: { source: string }) {
  const rows = source
    .split("\n")
    .filter((l) => !/^\|\s*-/.test(l))
    .map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
  const [head, ...body] = rows;
  return (
    <View style={{ gap: space(1) }}>
      {body.map((r, i) => (
        <View key={i} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: space(1.5), gap: 4, backgroundColor: colors.card }}>
          {r.map((cell, j) => (
            <Text key={j} style={{ color: colors.ink, fontSize: fonts.small, lineHeight: 20 }}>
              {j === 0 ? null : <Text style={{ color: colors.muted }}>{head?.[j]} : </Text>}
              <Text style={j === 0 ? { fontWeight: "700" } : undefined}>
                <Inline text={cell} />
              </Text>
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith("**") && p.endsWith("**")) return <Text key={i} style={{ fontWeight: "700" }}>{p.slice(2, -2)}</Text>;
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(p);
        if (link)
          return (
            <Text key={i} accessibilityRole="link" style={{ color: colors.orangeText, textDecorationLine: "underline" }} onPress={() => void Linking.openURL(link[2]!)}>
              {link[1]}
            </Text>
          );
        return <Text key={i}>{p}</Text>;
      })}
    </>
  );
}
