import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";

export default function App() {
  return (
    <View style={styles.screen}>
      <StatusBar style="auto" />
      <View style={styles.panel}>
        <Text style={styles.eyebrow}>DELIVERY ASSISTANT</Text>
        <Text style={styles.title}>AI Resource Bridge</Text>
        <Text style={styles.status}>بيئة التطبيق الأساسية جاهزة</Text>
        <Text style={styles.description}>
          هذه نسخة تأسيسية. لم يتم تفعيل البحث أو فحص الروابط أو تنزيل الملفات
          بعد. ستضاف هذه الوظائف بعد بناء عقود التحقق والأمان واختبارها.
        </Text>
        <View style={styles.indicator}>
          <View style={styles.dot} />
          <Text style={styles.indicatorText}>App shell · Initial setup</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
    backgroundColor: "#10151d"
  },
  panel: {
    padding: 24,
    borderRadius: 20,
    backgroundColor: "#1a2431",
    borderWidth: 1,
    borderColor: "#2b3a4c"
  },
  eyebrow: {
    color: "#8da8c5",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 2
  },
  title: {
    color: "#f3f6fa",
    fontSize: 27,
    fontWeight: "700",
    marginTop: 12
  },
  status: {
    color: "#b9d5c5",
    fontSize: 17,
    fontWeight: "600",
    marginTop: 22,
    textAlign: "right"
  },
  description: {
    color: "#bdc8d5",
    fontSize: 14,
    lineHeight: 23,
    marginTop: 12,
    textAlign: "right"
  },
  indicator: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 28,
    gap: 9
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#e5b85c"
  },
  indicatorText: {
    color: "#8da8c5",
    fontSize: 12
  }
});
