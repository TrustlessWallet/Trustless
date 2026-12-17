import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { Text } from './StyledText';
import SmallNativeSheetOutline from './SmallNativeSheetOutline';

type MenuItem = {
    icon: React.ComponentProps<typeof Feather>['name'];
    label: string;
    detail?: string;
    onPress: () => void;
};

export default function SmallSheetMenu({ items }: { items: MenuItem[] }) {
    const { theme: { colors } } = useTheme();
    return (
        <View style={[styles.container, { backgroundColor: colors.background }]}>
            {items.map(({ icon, label, detail, onPress }) => (
                <TouchableOpacity key={label} accessibilityRole="button" onPress={onPress}
                    style={[styles.row, { borderBottomColor: colors.border }]}>
                    <Feather name={icon} size={22} color={colors.primary} />
                    <View style={styles.copy}>
                        <Text style={{ fontSize: 16, color: colors.primary }}>{label}</Text>
                        {detail && <Text style={{ fontSize: 13, color: colors.muted }}>{detail}</Text>}
                    </View>
                    <Feather name="chevron-right" size={20} color={colors.muted} />
                </TouchableOpacity>
            ))}
            <SmallNativeSheetOutline />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { paddingHorizontal: 24, paddingBottom: 24 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 72,
        paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
    copy: { flex: 1, gap: 4 },
});
