import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import type { DownloadApprovalBinding } from "../src/security/download-approval-gate.mjs";

export interface DownloadApprovalCardProps {
  readonly title: string;
  readonly sourceLabel: string;
  readonly binding: DownloadApprovalBinding;
  /** Called only after the user presses the explicit approval button. */
  readonly onApprove: (binding: DownloadApprovalBinding) => void | Promise<void>;
  readonly onCancel: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const FORMAT_LABELS: Record<DownloadApprovalBinding["expectedExtension"], string> = {
  glb: "GLB · نموذج ثلاثي الأبعاد",
  png: "PNG · صورة",
  jpg: "JPG · صورة",
  jpeg: "JPEG · صورة"
};

/**
 * A reusable confirmation surface. It deliberately does not create or store
 * approval tokens; the trusted parent callback issues and consumes one
 * immediately before starting the native download.
 */
export function DownloadApprovalCard({
  title,
  sourceLabel,
  binding,
  onApprove,
  onCancel
}: DownloadApprovalCardProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function approveFromUserPress() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const frozenBinding = Object.freeze({
        candidateId: binding.candidateId,
        inspectedUrl: binding.inspectedUrl,
        expectedExtension: binding.expectedExtension,
        maxBytes: binding.maxBytes
      });
      await onApprove(frozenBinding);
    } catch {
      setError("تعذرت الموافقة على التنزيل. لم يتم تأكيد نجاح العملية.");
    } finally {
      setPending(false);
    }
  }

  return (
    <View style={styles.card} accessibilityLiveRegion="polite">
      <Text style={styles.eyebrow}>موافقة مطلوبة</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.warning}>
        لن يبدأ التنزيل إلا بعد موافقتك. افحص المصدر والرابط قبل المتابعة.
      </Text>

      <View style={styles.details}>
        <Detail label="المصدر" value={sourceLabel} />
        <Detail label="الرابط الذي تم فحصه" value={binding.inspectedUrl} selectable />
        <Detail label="نوع الملف" value={FORMAT_LABELS[binding.expectedExtension]} />
        <Detail label="الحد الأقصى للحجم" value={formatBytes(binding.maxBytes)} />
      </View>

      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="أوافق على تنزيل هذا الملف"
        disabled={pending}
        onPress={approveFromUserPress}
        style={({ pressed }) => [
          styles.approveButton,
          pressed && !pending ? styles.pressed : null,
          pending ? styles.disabled : null
        ]}
      >
        {pending
          ? <ActivityIndicator color="#101820" />
          : <Text style={styles.approveText}>أوافق على التنزيل</Text>}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="إلغاء طلب التنزيل"
        disabled={pending}
        onPress={onCancel}
        style={[styles.cancelButton, pending ? styles.disabled : null]}
      >
        <Text style={styles.cancelText}>إلغاء</Text>
      </Pressable>
    </View>
  );
}

function Detail({ label, value, selectable = false }: {
  readonly label: string;
  readonly value: string;
  readonly selectable?: boolean;
}) {
  return (
    <View style={styles.detail}>
      <Text style={styles.label}>{label}</Text>
      <Text selectable={selectable} style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    padding: 20,
    borderRadius: 18,
    backgroundColor: "#1a2431",
    borderWidth: 1,
    borderColor: "#43556a",
    gap: 12
  },
  eyebrow: {
    color: "#f0c36d",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "right"
  },
  title: {
    color: "#f3f6fa",
    fontSize: 20,
    fontWeight: "700",
    textAlign: "right"
  },
  warning: {
    color: "#e8d6b0",
    fontSize: 13,
    lineHeight: 21,
    textAlign: "right"
  },
  details: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#111923",
    gap: 12
  },
  detail: { gap: 4 },
  label: {
    color: "#8da8c5",
    fontSize: 11,
    fontWeight: "700",
    textAlign: "right"
  },
  value: {
    color: "#e7edf4",
    fontSize: 13,
    lineHeight: 20,
    textAlign: "left"
  },
  error: {
    color: "#ff9b9b",
    fontSize: 12,
    textAlign: "right"
  },
  approveButton: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    backgroundColor: "#f0c36d",
    paddingHorizontal: 16
  },
  approveText: {
    color: "#101820",
    fontSize: 14,
    fontWeight: "800"
  },
  cancelButton: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#526477"
  },
  cancelText: {
    color: "#d6e0eb",
    fontSize: 13,
    fontWeight: "600"
  },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.55 }
});
