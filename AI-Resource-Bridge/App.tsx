import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StatusBar,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { openDatabaseAsync } from "expo-sqlite";
import { nativeApprovalTokenFactory, nativeDnsResolver, nativeFileDownloadClient, nativeHttpClient, nativeProviderCredentialClient, nativeResourceStorageClient } from "./modules/secure-http-transport";
import { initializeLocalResourceStorage } from "./src/storage/initialize-local-resource-storage.mjs";
import { createSafeUrlGuard } from "./src/security/safe-url.mjs";
import { createDownloadApprovalGate } from "./src/security/download-approval-gate.mjs";
import type { DownloadApprovalBinding } from "./src/security/download-approval-gate.mjs";
import { createApprovedDownloadExecutor } from "./src/security/approved-download-executor.mjs";
import { createLocalResourceDownloadService } from "./src/storage/local-resource-download-service.mjs";
import type { AvailableLibraryResourceRecord } from "./src/storage/resource-repository.mjs";
import type { ResourceCandidate } from "./src/types/resources";
import { createDefaultSearchCoordinator, createDefaultWikimediaImageInspector } from "./src/search/create-default-search-coordinator.mjs";
import { createOpenAICompatibleProvider } from "./src/ai/openai-compatible-provider.mjs";
import { createResourceAssistant } from "./src/ai/resource-assistant.mjs";
import { RESOURCE_TOOL_DEFINITIONS } from "./src/ai/resource-tool-definitions.mjs";
import { createResourceToolHandlers } from "./src/dispatcher/resource-tool-handlers.mjs";
import { createToolDispatcher } from "./src/dispatcher/tool-dispatcher.mjs";

const searchCoordinator = createDefaultSearchCoordinator({ nativeHttpClient, nativeDnsResolver });
const imageInspector = createDefaultWikimediaImageInspector({ nativeHttpClient, nativeDnsResolver });

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function App() {
  const [storageStatus, setStorageStatus] = useState("جارٍ تهيئة التخزين المحلي...");
  const [recoveryStatus, setRecoveryStatus] = useState("يتم فحص العمليات غير المكتملة");
  const [maintenanceStatus, setMaintenanceStatus] = useState("يتم فحص الملفات المؤقتة والعمليات المتوقفة");
  const [resources, setResources] = useState<readonly AvailableLibraryResourceRecord[]>([]);
  const [initializedStorage, setInitializedStorage] = useState<Awaited<ReturnType<typeof initializeLocalResourceStorage>> | null>(null);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [testingAccessId, setTestingAccessId] = useState<string | null>(null);
  const [accessTestStatus, setAccessTestStatus] = useState("لم يتم اختبار القراءة الآمنة بعد");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<readonly ResourceCandidate[]>([]);
  const [searchStatus, setSearchStatus] = useState("ابحث عن صور حقيقية عبر Wikimedia Commons");
  const [searching, setSearching] = useState(false);
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [inspectionResults, setInspectionResults] = useState<Record<string, string>>({});
  const [inspectionBindings, setInspectionBindings] = useState<Record<string, Awaited<ReturnType<typeof imageInspector.inspect>>>>({});
  const [downloadService, setDownloadService] = useState<ReturnType<typeof createLocalResourceDownloadService> | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadResults, setDownloadResults] = useState<Record<string, string>>({});
  const [providerApiKey, setProviderApiKey] = useState("");
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [connectingAI, setConnectingAI] = useState(false);
  const [aiModel, setAiModel] = useState("gpt-4o-mini");
  const [resourceAssistant, setResourceAssistant] = useState<ReturnType<typeof createResourceAssistant> | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const [aiStatus, setAiStatus] = useState("لم يتم ربط نموذج ذكاء اصطناعي بعد");
  const [sendingAIMessage, setSendingAIMessage] = useState(false);
  const inspectedCandidateCache = useRef(new Map<string, Awaited<ReturnType<typeof imageInspector.inspect>>>());

  const refreshLibrary = useCallback(async () => {
    if (!initializedStorage) return;
    setLoadingLibrary(true);
    try {
      const available = await initializedStorage.repository.listAvailableResources();
      setResources(available);
    } finally {
      setLoadingLibrary(false);
    }
  }, [initializedStorage]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const database = await openDatabaseAsync("delivery-assistant.db");
      const initialized = await initializeLocalResourceStorage({
        database,
        storageClient: nativeResourceStorageClient
      });
      if (!active) return;
      setInitializedStorage(initialized);
      void nativeProviderCredentialClient.has("openai").then(configured => {
        if (active) setProviderConfigured(configured);
      }).catch(() => {
        if (active) setProviderConfigured(false);
      });
      const guard = createSafeUrlGuard({ resolveHost: async hostname => [...await nativeDnsResolver(hostname)] });
      const approvalGate = createDownloadApprovalGate({ tokenFactory: nativeApprovalTokenFactory });
      const approvedExecutor = createApprovedDownloadExecutor({
        gate: approvalGate,
        guard,
        nativeClient: nativeFileDownloadClient
      });
      setDownloadService(createLocalResourceDownloadService({
        repository: initialized.repository,
        executor: approvedExecutor,
        storageClient: nativeResourceStorageClient,
        cleanupTempFile: token => { nativeFileDownloadClient.deleteTempFile(token); },
        idFactory: kind => `${kind === "operation" ? "op" : "local"}-${nativeApprovalTokenFactory()}`,
        quotaManager: initialized.quotaManager
      }));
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
      setRecoveryStatus(pending.length > 0
        ? `استعيد ${recovered} من ${checked} عملية؛ ${pending.length} تحتاج إعادة المحاولة`
        : checked === 0
          ? "لا توجد عمليات تنزيل سابقة تحتاج إلى استرداد"
          : `تم التحقق من واسترداد ${recovered} عملية سابقة`);
    })().catch(() => {
      if (!active) return;
      setStorageStatus("تعذر تهيئة التخزين المحلي");
      setRecoveryStatus("لن يتم عرض أي مورد محلي قبل اكتمال التحقق");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (initializedStorage) void refreshLibrary().catch(() => {
      setStorageStatus("تعذر قراءة المكتبة المحلية");
    });
  }, [initializedStorage, refreshLibrary]);

  const runImageSearch = async () => {
    const query = searchQuery.trim();
    if (!query || searching) return;
    setSearching(true);
    setSearchResults([]);
    setSearchStatus("جارٍ البحث والتحقق من اتصال المصدر...");
    try {
      const result = await searchCoordinator.search({
        resourceType: "image",
        description: query,
        requirements: [],
        verificationLevel: "medium",
        maxResults: 10
      });
      setSearchResults(result.candidates);
      setSearchStatus(result.candidates.length > 0
        ? `عُثر على ${result.candidates.length} نتيجة. الترخيص يحتاج مراجعة قبل الاستخدام.`
        : result.errors.length > 0
          ? `تعذر الوصول إلى مصدر البحث (${result.errors.join("، ")}). تحقق من الاتصال ثم أعد المحاولة.`
          : "اكتمل الاتصال بالمصدر دون نتائج مطابقة. جرّب وصفًا آخر.");
    } catch {
      setSearchStatus("تعذر البحث الآمن. تحقق من اتصال الإنترنت ثم أعد المحاولة.");
    } finally {
      setSearching(false);
    }
  };

  const inspectImageCandidate = async (candidate: ResourceCandidate) => {
    if (inspectingId) return;
    setInspectingId(candidate.id);
    setInspectionResults(current => ({ ...current, [candidate.id]: "جارٍ فحص الرابط والحجم ونوع الملف..." }));
    try {
      const result = await imageInspector.inspect(candidate);
      inspectedCandidateCache.current.set(candidate.id, result);
      setInspectionBindings(current => ({ ...current, [candidate.id]: result }));
      setInspectionResults(current => ({
        ...current,
        [candidate.id]: `اجتاز الفحص: ${result.summary.contentType} · ${formatBytes(result.summary.byteSize)} · ${result.binding.expectedExtension.toUpperCase()}`
      }));
    } catch (error) {
      inspectedCandidateCache.current.delete(candidate.id);
      setInspectionBindings(current => {
        const next = { ...current };
        delete next[candidate.id];
        return next;
      });
      setInspectionResults(current => ({ ...current, [candidate.id]: `فشل الفحص: ${error instanceof Error ? error.message.slice(0, 180) : "تعذر التحقق من المورد"}. لم يُسمح بالتنزيل.` }));
    } finally {
      setInspectingId(null);
    }
  };

  const requestImageDownload = (candidate: ResourceCandidate) => {
    const inspected = inspectionBindings[candidate.id];
    if (!inspected || !downloadService) {
      Alert.alert("التنزيل غير جاهز", "افحص المورد أولًا وانتظر اكتمال تهيئة التخزين.");
      return;
    }
    const license = typeof inspected.metadata.license === "string"
      ? inspected.metadata.license
      : "غير معروف — تحقق من صفحة المصدر قبل الاستخدام";
    Alert.alert(
      "تأكيد تنزيل المورد",
      `الملف: ${inspected.metadata.displayName}\nالحجم: ${formatBytes(inspected.binding.maxBytes)}\nالترخيص: ${license}\n\nسيتم تنزيل الملف إلى مساحة التطبيق الخاصة وفحصه قبل حفظه. هل توافق؟`,
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "أوافق، نزّل الملف",
          onPress: () => {
            void (async () => {
              setDownloadingId(candidate.id);
              setDownloadResults(current => ({ ...current, [candidate.id]: "جارٍ التنزيل والتحقق والحفظ..." }));
              try {
                const result = await downloadService.download(inspected.binding, inspected.metadata);
                await refreshLibrary();
                setDownloadResults(current => ({
                  ...current,
                  [candidate.id]: result.state === "AVAILABLE"
                    ? `تم الحفظ والتحقق: ${result.displayName} · ${formatBytes(result.byteSize)}`
                    : "اكتمل الطلب لكن المورد لم يصبح متاحًا."
                }));
              } catch (error) {
                const detail = error instanceof Error
                  ? error.message.replace(/[\r\n]+/g, " ").slice(0, 180)
                  : "سبب غير معروف";
                setDownloadResults(current => ({
                  ...current,
                  [candidate.id]: `فشل التنزيل أو التحقق: ${detail}. لم تتم إضافة المورد إلى المكتبة.`
                }));
              } finally {
                setDownloadingId(null);
              }
            })();
          }
        }
      ]
    );
  };


  const confirmModelDownload = (candidateId: string): Promise<boolean> => new Promise(resolve => {
    const inspected = inspectedCandidateCache.current.get(candidateId);
    if (!inspected) {
      Alert.alert("الفحص مطلوب", "لم يتم العثور على نتيجة فحص صالحة لهذا المورد. أعد البحث والفحص.");
      resolve(false);
      return;
    }
    const license = typeof inspected.metadata.license === "string"
      ? inspected.metadata.license
      : "غير معروف — تحقق من صفحة المصدر";
    Alert.alert(
      "موافقة صريحة على التنزيل",
      `طلب النموذج تنزيل: ${inspected.metadata.displayName}\nالحجم الأقصى: ${formatBytes(inspected.binding.maxBytes)}\nالترخيص: ${license}\n\nلن يبدأ التنزيل إلا إذا وافقت الآن.`,
      [
        { text: "رفض", style: "cancel", onPress: () => resolve(false) },
        { text: "أوافق على التنزيل", onPress: () => resolve(true) }
      ],
      { cancelable: false, onDismiss: () => resolve(false) }
    );
  });

  const connectAIProvider = async () => {
    if (connectingAI) return;
    if (!initializedStorage?.localResourceAccessService || !downloadService) {
      Alert.alert("التطبيق غير جاهز", "انتظر اكتمال تهيئة التخزين والتنزيل الآمن.");
      return;
    }
    setConnectingAI(true);
    setAiStatus("جارٍ إعداد الاتصال الآمن...");
    try {
      if (providerApiKey.trim()) {
        await nativeProviderCredentialClient.store("openai", providerApiKey.trim());
        setProviderApiKey("");
      }
      const configured = await nativeProviderCredentialClient.has("openai");
      if (!configured) {
        setAiStatus("أدخل مفتاح API لحفظه داخل Android Keystore.");
        return;
      }
      const guard = createSafeUrlGuard({
        resolveHost: async hostname => [...await nativeDnsResolver(hostname)]
      });
      const provider = createOpenAICompatibleProvider({
        nativeHttpClient,
        guard,
        endpoint: "https://api.openai.com/v1/chat/completions",
        credentialAlias: "openai",
        model: aiModel.trim() || "gpt-4o-mini"
      });
      const handlers = createResourceToolHandlers({
        searchCoordinator,
        inspectCandidate: async (candidate, context) => {
          const result = await imageInspector.inspect(candidate, context);
          inspectedCandidateCache.current.set(candidate.id, result);
          return result;
        },
        downloadResource: async (binding, metadata) => {
          const approvedBinding: DownloadApprovalBinding = {
            candidateId: binding.candidateId,
            inspectedUrl: binding.inspectedUrl,
            expectedExtension: binding.expectedExtension as DownloadApprovalBinding["expectedExtension"],
            maxBytes: binding.maxBytes
          };
          if (typeof metadata.sourceId !== "string" || typeof metadata.displayName !== "string") {
            throw new TypeError("Inspected resource metadata is invalid.");
          }
          const approvedMetadata = {
            sourceId: metadata.sourceId,
            displayName: metadata.displayName
          };
          const result = await downloadService.download(approvedBinding, approvedMetadata);
          await refreshLibrary();
          return result;
        },
        localResourceAccessService: initializedStorage.localResourceAccessService
      });
      const dispatcher = createToolDispatcher({
        handlers,
        authorizeDownload: async ({ candidateId }) => confirmModelDownload(candidateId)
      });
      const runtime = createResourceAssistant({
        provider,
        dispatchTool: dispatcher,
        toolDefinitions: RESOURCE_TOOL_DEFINITIONS
      });
      setResourceAssistant(runtime);
      setProviderConfigured(true);
      setChatMessages([]);
      setAiStatus("تم إعداد مزود OpenAI. أرسل رسالة لاختبار النموذج والأدوات.");
    } catch {
      setAiStatus("تعذر إعداد الاتصال. تحقق من المفتاح وإعدادات الشبكة.");
    } finally {
      setConnectingAI(false);
    }
  };

  const removeAIProviderCredential = async () => {
    try {
      await nativeProviderCredentialClient.delete("openai");
      setProviderConfigured(false);
      setResourceAssistant(null);
      setChatMessages([]);
      setAiStatus("تم حذف بيانات اعتماد المزود من التخزين الآمن.");
    } catch {
      setAiStatus("تعذر حذف بيانات اعتماد المزود.");
    }
  };

  const sendAIMessage = async () => {
    const message = chatInput.trim();
    if (!resourceAssistant || !message || sendingAIMessage) return;
    setChatInput("");
    setSendingAIMessage(true);
    setChatMessages(current => [...current, { role: "user", content: message }]);
    setAiStatus("النموذج يعالج الطلب...");
    try {
      const result = await resourceAssistant.sendMessage(message, {
        onToolEvent: event => setAiStatus(event.isError
          ? `تعذر تنفيذ الأداة: ${event.name}`
          : `تم تنفيذ الأداة: ${event.name}`)
      });
      const visible = result.history
        .filter((item: Record<string, unknown>) =>
          (item.role === "user" || item.role === "assistant") &&
          typeof item.content === "string" && item.content.trim().length > 0
        )
        .map((item: Record<string, unknown>) => ({
          role: item.role as "user" | "assistant",
          content: item.content as string
        }));
      setChatMessages(visible.slice(-12));
      setAiStatus(`اكتمل الرد. الأدوات المنفذة: ${result.toolCallsExecuted}`);
    } catch {
      setAiStatus("تعذر إكمال الطلب. تحقق من اتصال المزود أو ابدأ محادثة جديدة.");
      setChatMessages(current => [...current, { role: "assistant", content: "تعذر إكمال الطلب. حاول مرة أخرى." }]);
    } finally {
      setSendingAIMessage(false);
    }
  };

  const testLocalAccess = async (item: AvailableLibraryResourceRecord) => {
    const access = initializedStorage?.localResourceAccessService;
    if (!access) {
      Alert.alert("الوصول غير متاح", "خدمة القراءة الآمنة غير مفعلة في هذه النسخة.");
      return;
    }
    setTestingAccessId(item.local_resource_id);
    setAccessTestStatus("جارٍ التحقق من المورد وقراءة أجزاء الملف...");
    let handleId: string | null = null;
    try {
      const handle = await access.createHandle(item.local_resource_id);
      if (!handle) throw new Error("المورد غير متاح أو لم يجتز فحص السلامة.");
      handleId = handle.handleId;
      let offset = 0;
      while (offset < handle.byteSize) {
        const chunk = await access.readChunk(handle.handleId, offset, 64 * 1024);
        if (chunk.byteCount < 1) throw new Error("انتهت القراءة قبل اكتمال الملف.");
        offset += chunk.byteCount;
        if (offset > handle.byteSize || chunk.eof !== (offset === handle.byteSize)) {
          throw new Error("استجابة القراءة لا تطابق حجم الملف.");
        }
      }
      setAccessTestStatus(`نجح اختبار القراءة الآمنة: ${item.display_name} · ${formatBytes(offset)}`);
      Alert.alert("نجح الاختبار", `تمت قراءة ${formatBytes(offset)} من المورد عبر صلاحية مؤقتة للقراءة فقط.`);
    } catch {
      if (handleId) await access.revokeHandle(handleId).catch(() => false);
      setAccessTestStatus("فشل اختبار القراءة الآمنة؛ لم يُعرض محتوى المورد.");
      Alert.alert("فشل الاختبار", "تعذر إكمال القراءة الآمنة. لم يتم منح وصول بديل أو فتح مسار الملف.");
    } finally {
      setTestingAccessId(null);
    }
  };

  const confirmDelete = (item: AvailableLibraryResourceRecord) => {
    if (!initializedStorage?.deletionService) {
      Alert.alert("الحذف غير متاح", "خدمة الحذف الآمن غير متاحة في هذه النسخة.");
      return;
    }
    Alert.alert(
      "حذف المورد؟",
      `سيتم حذف "${item.display_name}" نهائيًا من التخزين المحلي. لا يمكن التراجع عن هذه العملية.`,
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "حذف نهائي",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setDeletingId(item.local_resource_id);
              try {
                const result = await initializedStorage.deletionService!.deleteAfterUserConfirmation(item.local_resource_id);
                await refreshLibrary();
                if (result.state === "QUARANTINED") {
                  Alert.alert("تم عزل المورد", "لم يُحذف الملف لأن بيانات سلامته لم تتطابق. بقي معزولًا لحمايته.");
                }
              } catch {
                Alert.alert("تعذر الحذف", "لم يكتمل الحذف. سيبقى المورد محجوزًا حتى إعادة المحاولة الآمنة.");
                await refreshLibrary().catch(() => undefined);
              } finally {
                setDeletingId(null);
              }
            })();
          }
        }
      ]
    );
  };

  const renderResource = ({ item }: { item: AvailableLibraryResourceRecord }) => {
    const deleting = deletingId === item.local_resource_id;
    const testing = testingAccessId === item.local_resource_id;
    return (
      <View style={styles.resourceCard}>
        <View style={styles.resourceInfo}>
          <Text style={styles.resourceName} numberOfLines={2}>{item.display_name}</Text>
          <Text style={styles.resourceMeta}>{item.extension.toUpperCase()} · {formatBytes(item.byte_size)}</Text>
          <Text style={styles.resourceMeta}>تم التحقق من سلامة الملف</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`اختبار القراءة الآمنة ${item.display_name}`}
          disabled={testing || testingAccessId !== null || deletingId !== null}
          onPress={() => { void testLocalAccess(item); }}
          style={({ pressed }) => [styles.accessButton, pressed && styles.pressed, (testing || testingAccessId !== null || deletingId !== null) && styles.disabled]}
        >
          {testing ? <ActivityIndicator color="#c8d8ff" /> : <Text style={styles.accessText}>اختبار القراءة</Text>}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`حذف ${item.display_name}`}
          disabled={deleting || deletingId !== null}
          onPress={() => confirmDelete(item)}
          style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed, (deleting || deletingId !== null) && styles.disabled]}
        >
          {deleting ? <ActivityIndicator color="#ffb8b8" /> : <Text style={styles.deleteText}>حذف</Text>}
        </Pressable>
      </View>
    );
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>DELIVERY ASSISTANT</Text>
        <Text style={styles.title}>AI Resource Bridge</Text>
        <Text style={styles.status}>{storageStatus}</Text>
        <Text style={styles.recovery}>{recoveryStatus}</Text>
        <Text style={styles.maintenance}>{maintenanceStatus}</Text>
        <Text style={styles.maintenance}>{accessTestStatus}</Text>
        <View style={styles.aiPanel}>
          <Text style={styles.sectionTitle}>ربط نموذج الذكاء الاصطناعي</Text>
          <Text style={styles.resourceMeta}>يُحفظ مفتاح API مشفرًا باستخدام Android Keystore، ولا يُرسل ضمن رسائل المحادثة.</Text>
          <TextInput
            value={providerApiKey}
            onChangeText={setProviderApiKey}
            placeholder={providerConfigured ? "مفتاح محفوظ — أدخل مفتاحًا جديدًا للاستبدال" : "أدخل مفتاح OpenAI API"}
            placeholderTextColor="#8295a8"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={!connectingAI}
            style={styles.searchInput}
          />
          <TextInput
            value={aiModel}
            onChangeText={setAiModel}
            placeholder="gpt-4o-mini"
            placeholderTextColor="#8295a8"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!connectingAI}
            style={styles.searchInput}
          />
          <View style={styles.aiActions}>
            <Pressable
              accessibilityRole="button"
              disabled={connectingAI || (!providerApiKey.trim() && !providerConfigured) || !initializedStorage}
              onPress={() => { void connectAIProvider(); }}
              style={({ pressed }) => [styles.searchButton, styles.aiConnectButton, pressed && styles.pressed, (connectingAI || (!providerApiKey.trim() && !providerConfigured) || !initializedStorage) && styles.disabled]}
            >
              {connectingAI ? <ActivityIndicator color="#d9e8ff" /> : <Text style={styles.searchButtonText}>حفظ المفتاح وتجهيز النموذج</Text>}
            </Pressable>
            {providerConfigured ? (
              <Pressable accessibilityRole="button" onPress={() => { void removeAIProviderCredential(); }} style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}>
                <Text style={styles.deleteText}>حذف المفتاح</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.searchStatus}>{aiStatus}</Text>
          {resourceAssistant ? (
            <View style={styles.chatPanel}>
              {chatMessages.slice(-8).map((message, index) => (
                <View key={`${index}-${message.role}`} style={message.role === "user" ? styles.userBubble : styles.assistantBubble}>
                  <Text style={styles.chatRole}>{message.role === "user" ? "أنت" : "المساعد"}</Text>
                  <Text style={styles.chatText}>{message.content}</Text>
                </View>
              ))}
              <TextInput
                value={chatInput}
                onChangeText={setChatInput}
                placeholder="اطلب البحث عن مورد أو قراءة ملف محفوظ..."
                placeholderTextColor="#8295a8"
                editable={!sendingAIMessage}
                multiline
                style={styles.chatInput}
              />
              <Pressable
                accessibilityRole="button"
                disabled={sendingAIMessage || !chatInput.trim()}
                onPress={() => { void sendAIMessage(); }}
                style={({ pressed }) => [styles.searchButton, pressed && styles.pressed, (sendingAIMessage || !chatInput.trim()) && styles.disabled]}
              >
                {sendingAIMessage ? <ActivityIndicator color="#d9e8ff" /> : <Text style={styles.searchButtonText}>إرسال إلى النموذج</Text>}
              </Pressable>
            </View>
          ) : null}
        </View>
        <View style={styles.searchPanel}>
          <Text style={styles.sectionTitle}>بحث حقيقي عن الصور</Text>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="مثال: blue sports car"
            placeholderTextColor="#8295a8"
            editable={!searching}
            returnKeyType="search"
            onSubmitEditing={() => { void runImageSearch(); }}
            style={styles.searchInput}
          />
          <Pressable
            accessibilityRole="button"
            disabled={searching || !searchQuery.trim()}
            onPress={() => { void runImageSearch(); }}
            style={({ pressed }) => [styles.searchButton, pressed && styles.pressed, (searching || !searchQuery.trim()) && styles.disabled]}
          >
            {searching ? <ActivityIndicator color="#d9e8ff" /> : <Text style={styles.searchButtonText}>بحث عبر الإنترنت</Text>}
          </Pressable>
          <Text style={styles.searchStatus}>{searchStatus}</Text>
          {searchResults.map(candidate => (
            <View key={candidate.id} style={styles.searchResult}>
              <Text style={styles.searchResultTitle}>{candidate.title}</Text>
              <Text style={styles.resourceMeta}>
                {String(candidate.metadata.license ?? "الترخيص غير معروف")} · {candidate.format?.toUpperCase() ?? "IMAGE"}
              </Text>
              <Text style={styles.resourceMeta}>
                {candidate.fileSizeBytes ? formatBytes(candidate.fileSizeBytes) : "الحجم غير معروف"} · Wikimedia Commons
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={inspectingId !== null}
                onPress={() => { void inspectImageCandidate(candidate); }}
                style={({ pressed }) => [styles.inspectButton, pressed && styles.pressed, inspectingId !== null && styles.disabled]}
              >
                {inspectingId === candidate.id
                  ? <ActivityIndicator color="#d9e8ff" />
                  : <Text style={styles.inspectButtonText}>فحص المورد</Text>}
              </Pressable>
              {inspectionResults[candidate.id]
                ? <Text style={styles.searchStatus}>{inspectionResults[candidate.id]}</Text>
                : null}
              {inspectionBindings[candidate.id]
                ? <Pressable
                    accessibilityRole="button"
                    disabled={!downloadService || downloadingId !== null}
                    onPress={() => requestImageDownload(candidate)}
                    style={({ pressed }) => [styles.downloadButton, pressed && styles.pressed, (!downloadService || downloadingId !== null) && styles.disabled]}
                  >
                    {downloadingId === candidate.id
                      ? <ActivityIndicator color="#dff3e8" />
                      : <Text style={styles.downloadButtonText}>تنزيل بعد موافقتك</Text>}
                  </Pressable>
                : null}
              {downloadResults[candidate.id]
                ? <Text style={styles.searchStatus}>{downloadResults[candidate.id]}</Text>
                : null}
            </View>
          ))}
        </View>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>المكتبة المحلية</Text>
          {loadingLibrary ? <ActivityIndicator color="#b9d5c5" /> : <Text style={styles.count}>{resources.length} موارد</Text>}
        </View>
        {!initializedStorage ? (
          <Text style={styles.empty}>تظهر المكتبة بعد اكتمال التهيئة والتحقق.</Text>
        ) : resources.length === 0 ? (
          <Text style={styles.empty}>لا توجد موارد محفوظة حاليًا. ستظهر الملفات التي يتم تنزيلها والتحقق منها هنا.</Text>
        ) : (
          <FlatList
            data={resources as AvailableLibraryResourceRecord[]}
            keyExtractor={item => item.local_resource_id}
            renderItem={renderResource}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            initialNumToRender={8}
            scrollEnabled={false}
          />
        )}
        <Text style={styles.description}>
          البحث عن الموارد متاح حاليًا عبر Wikimedia Commons للصور فقط. يمكن ربط نموذج OpenAI الآن؛ وتظل موافقة التنزيل مطلوبة من واجهة التطبيق.
          لا تعرض المكتبة مسارات الملفات الداخلية، ولا يُنفذ الحذف إلا بعد تأكيد صريح والتحقق من هوية الملف.
        </Text>
        <View style={styles.indicator}>
          <View style={styles.dot} />
          <Text style={styles.indicatorText}>Private storage · Recovery · Verified deletion</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", padding: 20, backgroundColor: "#10151d" },
  panel: { maxHeight: "94%", borderRadius: 20, backgroundColor: "#1a2431", borderWidth: 1, borderColor: "#2b3a4c" },
  panelContent: { padding: 22, paddingBottom: 30 },
  eyebrow: { color: "#8da8c5", fontSize: 11, fontWeight: "700", letterSpacing: 2 },
  title: { color: "#f3f6fa", fontSize: 27, fontWeight: "700", marginTop: 12 },
  status: { color: "#b9d5c5", fontSize: 16, fontWeight: "600", marginTop: 18, textAlign: "right" },
  recovery: { color: "#d8c99d", fontSize: 12, lineHeight: 20, marginTop: 8, textAlign: "right" },
  maintenance: { color: "#a8c2d8", fontSize: 11, lineHeight: 18, marginTop: 7, textAlign: "right" },
  aiPanel: { marginTop: 16, padding: 14, borderRadius: 13, backgroundColor: "#202d3b", borderWidth: 1, borderColor: "#3a4c60", gap: 9 },
  aiActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  aiConnectButton: { flex: 1, paddingHorizontal: 8 },
  chatPanel: { marginTop: 10, gap: 8 },
  userBubble: { alignSelf: "flex-end", maxWidth: "90%", backgroundColor: "#29445a", padding: 10, borderRadius: 12 },
  assistantBubble: { alignSelf: "flex-start", maxWidth: "90%", backgroundColor: "#26372f", padding: 10, borderRadius: 12 },
  chatRole: { color: "#9fb7cc", fontSize: 10, fontWeight: "700", marginBottom: 4 },
  chatText: { color: "#eef3f8", fontSize: 13, lineHeight: 19, textAlign: "right" },
  chatInput: { minHeight: 56, maxHeight: 120, borderWidth: 1, borderColor: "#42556a", borderRadius: 10, color: "#f3f6fa", padding: 12, textAlign: "right" },
  searchPanel: { marginTop: 18, padding: 14, borderRadius: 13, backgroundColor: "#202d3b", borderWidth: 1, borderColor: "#3a4c60", gap: 9 },
  searchInput: { minHeight: 44, borderRadius: 9, paddingHorizontal: 12, color: "#f3f6fa", backgroundColor: "#111b27", borderWidth: 1, borderColor: "#40536a", textAlign: "left" },
  searchButton: { minHeight: 42, alignItems: "center", justifyContent: "center", borderRadius: 9, backgroundColor: "#34516f" },
  searchButtonText: { color: "#d9e8ff", fontSize: 12, fontWeight: "700" },
  searchStatus: { color: "#bdc8d5", fontSize: 11, lineHeight: 18, textAlign: "right" },
  searchResult: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: "#3a4c60", gap: 3 },
  inspectButton: { minHeight: 34, alignSelf: "flex-start", paddingHorizontal: 13, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: "#293f56", borderWidth: 1, borderColor: "#526b85" },
  downloadButton: { minHeight: 36, alignSelf: "flex-start", paddingHorizontal: 13, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: "#244737", borderWidth: 1, borderColor: "#47765e" },
  downloadButtonText: { color: "#dff3e8", fontSize: 11, fontWeight: "700" },
  inspectButtonText: { color: "#d9e8ff", fontSize: 11, fontWeight: "700" },
  searchResultTitle: { color: "#f3f6fa", fontSize: 12, fontWeight: "600", textAlign: "right" },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 24, marginBottom: 10 },
  sectionTitle: { color: "#f3f6fa", fontSize: 18, fontWeight: "700" },
  count: { color: "#8da8c5", fontSize: 12 },
  list: { maxHeight: 280 },
  listContent: { gap: 9, paddingBottom: 4 },
  resourceCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 13, borderRadius: 13, backgroundColor: "#222f3e", borderWidth: 1, borderColor: "#34475b" },
  resourceInfo: { flex: 1, gap: 4 },
  resourceName: { color: "#f3f6fa", fontSize: 14, fontWeight: "600", textAlign: "right" },
  resourceMeta: { color: "#9fb0c2", fontSize: 11, textAlign: "right" },
  accessButton: { minWidth: 88, minHeight: 40, alignItems: "center", justifyContent: "center", paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: "#52688b", backgroundColor: "#293a55" },
  accessText: { color: "#c8d8ff", fontSize: 11, fontWeight: "700" },
  deleteButton: { minWidth: 64, minHeight: 40, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, borderRadius: 9, borderWidth: 1, borderColor: "#874b52", backgroundColor: "#482b32" },
  deleteText: { color: "#ffb8b8", fontSize: 12, fontWeight: "700" },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.45 },
  empty: { color: "#aebdca", fontSize: 13, lineHeight: 21, textAlign: "right", paddingVertical: 14 },
  description: { color: "#bdc8d5", fontSize: 12, lineHeight: 20, marginTop: 16, textAlign: "right" },
  indicator: { flexDirection: "row", alignItems: "center", marginTop: 20, gap: 9 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#b9d5c5" },
  indicatorText: { color: "#8da8c5", fontSize: 11 }
});
