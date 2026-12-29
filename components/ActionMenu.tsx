/**
 * A short list of actions for one item (long-press menus), styled like the app's other
 * modals instead of the iOS system action sheet.
 *
 *   <ActionMenu visible title="Lemon pasta" onClose={close}
 *     actions={[{ label: 'Add to Prep', icon: 'silverware-fork-knife', onPress: add }]} />
 */
import React from 'react';
import { Modal, Pressable, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, OVERLAYS, RADIUS, SPACING } from '@/constants/theme';
import { FONT, bodyStrongText, bodyText } from '@/constants/typography';

export type ActionMenuItem = {
  label: string;
  icon?: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  onPress: () => void;
};

type Props = {
  visible: boolean;
  title?: string;
  actions: ActionMenuItem[];
  onClose: () => void;
};

export default function ActionMenu({ visible, title, actions, onClose }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose} accessibilityLabel="Close menu">
        <Pressable style={styles.card} onPress={() => {}}>
          {title ? (
            <Text style={styles.title} numberOfLines={2}>
              {title}
            </Text>
          ) : null}
          {actions.map((a) => (
            <Pressable
              key={a.label}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              onPress={() => {
                onClose();
                a.onPress();
              }}
              accessibilityRole="button"
            >
              {a.icon ? <MaterialCommunityIcons name={a.icon} size={20} color={COLORS.textDark} style={styles.icon} /> : null}
              <Text style={styles.rowText}>{a.label}</Text>
            </Pressable>
          ))}
          <Pressable style={({ pressed }) => [styles.cancel, pressed && styles.rowPressed]} onPress={onClose} accessibilityRole="button">
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: OVERLAYS.medium,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
  } as ViewStyle,
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.lg,
    paddingTop: SPACING.lg,
    overflow: 'hidden',
  } as ViewStyle,
  title: {
    ...bodyStrongText,
    fontSize: FONT.size.lg,
    color: COLORS.textDark,
    textAlign: 'center',
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
  } as TextStyle,
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E0E0E0',
  } as ViewStyle,
  rowPressed: {
    backgroundColor: '#F2F2F2',
  } as ViewStyle,
  icon: {
    marginRight: SPACING.md,
  },
  rowText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
  } as TextStyle,
  cancel: {
    paddingVertical: SPACING.md,
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E0E0E0',
  } as ViewStyle,
  cancelText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textMuted,
  } as TextStyle,
});
