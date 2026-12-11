import { useEffect, useState } from "react";
import { openDatabaseAsync } from "expo-sqlite";
import { StatusBar, StyleSheet, Text, View } from "react-native";
import { nativeResourceStorageClient } from "./modules/secure-http-transport";
import { initializeLocalResourceStorage } from "./src/storage/initialize-local-resource-storage.mjs";

export default function App() {
  const [storageStatus, setStorageStatus] = useState("جارٍ تهيئة التخزين المحلي...");
  const [recoveryStatus, setRecoveryStatus] = useState("يتم فحص العمليات غير المكتملة");
  const [maintenanceStatus, setMaintenanceStatus] = useState("يتم فحص الملفات المؤقتة والعمليات المتوقفة");

  useEffect(() => {
    let active = true;

    void (async () => {
      const database = await openDatabaseAsync("delivery-assistant.db");
      const initialized = await initializeLocalResourceStorage({
        database,
        storageClient: nativeResourceStorageClient
      });

      if (!active) return;
      setStorageStatus("قاعدة البيانات والتخزين المحلي جاهزان");
      const { checked, recovered, pending } = initialized.recoveryResult;
      const staleCount = initialized.staleOperationRecovery.failed;
      const cleanup = initialized.stagingCleanup;
      const deletion = initialized.deletionRecovery;
      if (cleanup.available === false) {
        setMaintenanceStatus(`حذف مسترد: ${deletion.deleted} · موارد معزولة: ${deletion.quarantined} · حذف مؤجل: ${deletion.pending} · تنظيف الملفات المؤقتة غير متاح`);
      } else {
        setMaintenanceStatus(`عمليات متوقفة: ${staleCount} · حذف مسترد: ${deletion.deleted} · موارد معزولة: ${deletion.quarantined} · حذف مؤجل: ${deletion.pending} · ملفات مؤقتة محذوفة: ${cleanup.deleted} · إخفاقات التنظيف: ${cleanup.failed}`);
      }
      if (pending.length > 0) {
        setRecoveryStatus(`استعيد ${recovered} من ${checked} عملية؛ ${pending.length} تحتاج إعادة المحاولة`);
      } else {
        setRecoveryStatus(checked === 0
          ? "لا توجد عمليات تنزيل سابقة تحتاج إلى استرداد"
          : `تم التحقق من واسترداد ${recovered} عملية سابقة`);
      }
    })().catch(() => {
      if (!active) return;
      setStorageStatus("تعذر تهيئة التخزين المحلي");
      setRecoveryStatus("لن يتم عرض أي مورد محلي قبل اكتمال التحقق");
    });

    return () => {
      active = false;
    };
  }, []);

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <View style={styles.panel}>
        <Text style={styles.eyebrow}>DELIVERY ASSISTANT</Text>
        <Text style={styles.title}>AI Resource Bridge</Text>
        <Text style={styles.status}>{storageStatus}</Text>
        <Text style={styles.recovery}>{recoveryStatus}</Text>
        <Text style={styles.maintenance}>{maintenanceStatus}</Text>
        <Text style={styles.description}>
          هذه نسخة تأسيسية. لم يتم تفعيل مزودات البحث أو ربط نموذج ذكاء اصطناعي فعلي بعد.
          يبدأ التطبيق بتهيئة قاعدة البيانات واسترداد عمليات التخزين غير المكتملة قبل إتاحة المكتبة المحلية.
        </Text>
        <View style={styles.indicator}>
          <View style={styles.dot} />
          <Text style={styles.indicatorText}>Private storage · Recovery · Staging cleanup</Text>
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
  recovery: {
    color: "#d8c99d",
    fontSize: 13,
    lineHeight: 21,
    marginTop: 9,
    textAlign: "right"
  },
  maintenance: {
    color: "#a8c2d8",
    fontSize: 12,
    lineHeight: 20,
    marginTop: 8,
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
    backgroundColor: "#b9d5c5"
  },
  indicatorText: {
    color: "#8da8c5",
    fontSize: 12
  }
});
