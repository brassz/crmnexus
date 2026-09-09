import { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  ActivityIndicator,
  Pressable,
  Modal,
  ScrollView,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/lib/api';
import { formatDate, formatPhone } from '@/lib/format';
import { useAuthStore } from '@/stores/auth';
import { colors, spacing, radius } from '@/theme';

interface ClientDocument {
  id: string;
  name: string;
  file_type?: string | null;
  file_size?: number | null;
  created_at: string;
  clients?: {
    id: string;
    name: string;
    phone?: string;
    whatsapp?: string;
  } | null;
  uploader?: {
    id: string;
    name: string;
  } | null;
}

interface ClientFolder {
  clientId: string;
  clientName: string;
  phone?: string;
  docs: ClientDocument[];
}

function formatBytes(size?: number | null) {
  if (!size || size <= 0) return '—';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function fileKindLabel(doc: ClientDocument) {
  const type = (doc.file_type || '').toLowerCase();
  const name = (doc.name || '').toLowerCase();
  if (type.includes('video') || /\.(mp4|mov|webm|mkv)$/.test(name)) return 'Vídeo';
  if (type.includes('image') || /\.(png|jpe?g|webp|gif)$/.test(name)) return 'Imagem';
  if (type.includes('pdf') || name.endsWith('.pdf')) return 'PDF';
  return 'Arquivo';
}

export default function DocumentsScreen() {
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState<'oficial' | 'outros'>('oficial');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const role = useAuthStore((s) => s.user?.role);
  const canViewAll = role === 'admin' || role === 'manager';
  const isOficial = channel === 'oficial';

  const { data: documents, isLoading } = useQuery({
    queryKey: ['documents', search, channel],
    queryFn: () =>
      api
        .get('/documents', {
          params: {
            search: search || undefined,
            source: isOficial ? 'nexus_oficial' : 'outros',
          },
        })
        .then((r) => r.data.data as ClientDocument[]),
  });

  const folders = useMemo(() => {
    const map = new Map<string, ClientFolder>();
    for (const doc of documents || []) {
      const clientId = doc.clients?.id || 'sem-cliente';
      const existing = map.get(clientId);
      if (existing) {
        existing.docs.push(doc);
      } else {
        map.set(clientId, {
          clientId,
          clientName: doc.clients?.name || 'Sem cliente',
          phone: doc.clients?.whatsapp || doc.clients?.phone,
          docs: [doc],
        });
      }
    }
    return [...map.values()].sort((a, b) =>
      a.clientName.localeCompare(b.clientName, 'pt-BR')
    );
  }, [documents]);

  const selectedFolder = folders.find((f) => f.clientId === selectedClientId) || null;

  const renderFolder = ({ item }: { item: ClientFolder }) => (
    <Pressable style={styles.folderCard} onPress={() => setSelectedClientId(item.clientId)}>
      <View style={styles.folderIconWrap}>
        <Ionicons name="folder" size={40} color="#F59E0B" />
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{item.docs.length}</Text>
        </View>
      </View>
      <Text style={styles.folderName} numberOfLines={2}>
        {item.clientName}
      </Text>
      {item.phone ? (
        <Text style={styles.folderPhone} numberOfLines={1}>
          {formatPhone(item.phone)}
        </Text>
      ) : null}
    </Pressable>
  );

  return (
    <View style={styles.container}>
      <Text style={styles.hint}>
        {isOficial
          ? canViewAll
            ? 'Atendimento Nexus Oficial — você vê todos os documentos da equipe'
            : 'Atendimento Nexus Oficial — você vê apenas os documentos que arquivou'
          : canViewAll
            ? 'Demais conexões — você vê todos os documentos da equipe'
            : 'Demais conexões — você vê apenas os documentos que arquivou'}
      </Text>
      <View style={styles.channelRow}>
        <Pressable
          style={[styles.channelBtn, isOficial && styles.channelBtnActive]}
          onPress={() => {
            setChannel('oficial');
            setSelectedClientId(null);
          }}
        >
          <Text style={[styles.channelText, isOficial && styles.channelTextActive]}>
            Nexus Oficial
          </Text>
        </Pressable>
        <Pressable
          style={[styles.channelBtn, !isOficial && styles.channelBtnActive]}
          onPress={() => {
            setChannel('outros');
            setSelectedClientId(null);
          }}
        >
          <Text style={[styles.channelText, !isOficial && styles.channelTextActive]}>
            Outros atendimentos
          </Text>
        </Pressable>
      </View>
      <View style={styles.searchWrap}>
        <TextInput
          style={styles.search}
          placeholder="Buscar cliente ou arquivo..."
          placeholderTextColor={colors.muted}
          value={search}
          onChangeText={setSearch}
        />
      </View>

      {isLoading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.lg }} />
      ) : (
        <FlatList
          data={folders}
          keyExtractor={(item) => item.clientId}
          renderItem={renderFolder}
          numColumns={2}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Ionicons name="folder-open-outline" size={40} color={colors.muted} />
              <Text style={styles.emptyTitle}>Nenhuma pasta ainda</Text>
              <Text style={styles.empty}>
                {canViewAll
                  ? 'Arquive um documento no WhatsApp para criar a pasta do cliente.'
                  : 'Você ainda não arquivou nenhum documento.'}
              </Text>
            </View>
          }
        />
      )}

      <Modal
        visible={!!selectedFolder}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedClientId(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={styles.modalTitleRow}>
                <Ionicons name="folder-open" size={22} color="#F59E0B" />
                <View style={styles.modalTitleText}>
                  <Text style={styles.modalTitle} numberOfLines={2}>
                    {selectedFolder?.clientName}
                  </Text>
                  {selectedFolder?.phone ? (
                    <Text style={styles.modalSubtitle}>{formatPhone(selectedFolder.phone)}</Text>
                  ) : null}
                  <Text style={styles.modalSubtitle}>
                    {selectedFolder?.docs.length || 0} arquivo
                    {(selectedFolder?.docs.length || 0) === 1 ? '' : 's'}
                  </Text>
                </View>
              </View>
              <Pressable onPress={() => setSelectedClientId(null)} hitSlop={12}>
                <Ionicons name="close" size={24} color={colors.muted} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={styles.modalList}>
              {(selectedFolder?.docs || []).map((doc) => (
                <View key={doc.id} style={styles.docRow}>
                  <View style={styles.docIcon}>
                    <Ionicons name="document-text" size={20} color="#10B981" />
                  </View>
                  <View style={styles.docBody}>
                    <Text style={styles.docName} numberOfLines={2}>
                      {doc.name}
                    </Text>
                    <Text style={styles.docMeta}>
                      {fileKindLabel(doc)} · {formatDate(doc.created_at)} ·{' '}
                      {formatBytes(doc.file_size)}
                    </Text>
                    {canViewAll && doc.uploader?.name ? (
                      <Text style={styles.docMeta}>Arquivado por {doc.uploader.name}</Text>
                    ) : null}
                  </View>
                </View>
              ))}
              {(selectedFolder?.docs.length || 0) === 0 ? (
                <Text style={styles.empty}>Pasta vazia</Text>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  hint: {
    color: colors.muted,
    fontSize: 12,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  channelRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  channelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingVertical: 8,
    alignItems: 'center',
    backgroundColor: colors.card,
  },
  channelBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  channelText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  channelTextActive: { color: '#fff' },
  searchWrap: { padding: spacing.md },
  search: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    color: colors.text,
  },
  list: { padding: spacing.md, paddingTop: 0, paddingBottom: spacing.xl },
  row: { gap: spacing.sm },
  folderCard: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
    alignItems: 'center',
    minHeight: 130,
  },
  folderIconWrap: {
    position: 'relative',
    marginBottom: spacing.sm,
  },
  badge: {
    position: 'absolute',
    right: -8,
    top: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  folderName: {
    color: colors.text,
    fontWeight: '600',
    fontSize: 14,
    textAlign: 'center',
  },
  folderPhone: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 4,
    textAlign: 'center',
  },
  emptyWrap: { alignItems: 'center', marginTop: spacing.xl, gap: spacing.sm },
  emptyTitle: { color: colors.text, fontWeight: '600', fontSize: 16 },
  empty: { color: colors.muted, textAlign: 'center', paddingHorizontal: spacing.lg },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    maxHeight: '80%',
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  modalTitleRow: { flex: 1, flexDirection: 'row', gap: spacing.sm, minWidth: 0 },
  modalTitleText: { flex: 1, minWidth: 0 },
  modalTitle: { color: colors.text, fontWeight: '700', fontSize: 17 },
  modalSubtitle: { color: colors.muted, fontSize: 12, marginTop: 2 },
  modalList: { padding: spacing.md, paddingBottom: spacing.xl },
  docRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  docIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(16,185,129,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docBody: { flex: 1, minWidth: 0 },
  docName: { color: colors.text, fontWeight: '600', fontSize: 14 },
  docMeta: { color: colors.muted, fontSize: 11, marginTop: 2 },
});
