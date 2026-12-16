import { useAppNotice } from '../components/AppNotice';
import React, { useState, useMemo } from 'react';
import { View, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, SafeAreaView } from 'react-native';
import { Text } from '../components/StyledText';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList, Wallet } from '../types';
import { useWallet } from '../contexts/WalletContext';
import { useTheme } from '../contexts/ThemeContext'; 
import { Theme } from '../constants/theme'; 

type navigation_prop = NativeStackNavigationProp<RootStackParamList, 'WalletSwitcher'>;

const WalletSwitcherScreen = () => {
    const navigation = useNavigation<navigation_prop>();
    const { wallets, activeWallet, switchWallet } = useWallet();
  const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');
    const { theme, isDark } = useTheme(); 
    const styles = useMemo(() => get_styles(theme), [theme]); 
    const [switching_to_wallet_id, set_switching_to_wallet_id] = useState<string | null>(null);


    const switching = React.useRef(false);
    const handle_switch_wallet = async (wallet_id: string) => {
    appNotice.dismiss();
        if (switching.current) return;
        if (wallet_id === activeWallet?.id) {
            navigation.goBack();
            return;
        }
        switching.current = true;
        set_switching_to_wallet_id(wallet_id);
        try {
            await switchWallet(wallet_id);
            if (navigation.isFocused()) navigation.goBack();
        } catch (error) {
            appNotice.show("Couldn’t switch wallets. Try again.");
        } finally {
            switching.current = false;
            set_switching_to_wallet_id(null);
        }
    };


    const handle_open_options = (wallet_id: string) => {
        navigation.navigate('WalletOptions', { wallet_id });
    };

    const render_wallet_item = ({ item }: { item: Wallet }) => {
        const is_active = activeWallet?.id === item.id;
        const is_switching = switching_to_wallet_id === item.id;
        const is_watch_only = item.type === 'watch-only';

        return (
            <TouchableOpacity
                accessibilityState={{ selected: is_active, busy: is_switching }}
                style={[styles.wallet_item, is_active && styles.active_item]}
                onPress={() => handle_switch_wallet(item.id)}
                activeOpacity={0.7}
                disabled={!!switching_to_wallet_id}
            >
                <View style={styles.wallet_info}>
                    <Text style={styles.wallet_name}>{item.name}</Text>
                </View>
                {is_switching ? (
                    <ActivityIndicator style={styles.loader} color={theme.colors.bitcoin} />
                ) : (
                    <View style={styles.actions_container}>
                        {is_watch_only && (
                            <View style={styles.watch_only_container}>
                                <Text style={{ color: theme.colors.muted }}>Watch-only </Text>
                                <Feather name="eye" size={16} color={theme.colors.muted} />
                            </View>
                        )}
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Options for ${item.name}`} hitSlop={8} disabled={!!switching_to_wallet_id} style={styles.action_button} onPress={() => handle_open_options(item.id)}>
                            <Feather name="more-vertical" size={20} color={theme.colors.primary} />
                        </TouchableOpacity>
                    </View>
                )}
            </TouchableOpacity>
        );
    };

    return (
        <View style={{ flex: 1 }}><SafeAreaView style={styles.container}>
            <FlatList
                data={wallets}
                renderItem={render_wallet_item}
                bounces={false}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.list_content}
                style={styles.list}
            />
            <View style={styles.footer}>
                <TouchableOpacity disabled={!!switching_to_wallet_id} style={styles.add_button} onPress={() => navigation.navigate('AddWalletOptions')}>
                    <Feather name="plus-circle" size={20} color={theme.colors.inversePrimary} />
                    <Text style={styles.add_button_text}>Add wallet</Text>
                </TouchableOpacity>
            </View>
        </SafeAreaView>{appNotice.pill}</View>
    );
};

const get_styles = (theme: Theme) => StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.colors.background,
    },
    list: {
        flex: 1,
    },
    list_content: {
        padding: 24,
        paddingBottom: 20,
        gap: 8,
    },
    wallet_item: {
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        minHeight: 64,
    },
    active_item: {
        borderColor: theme.colors.bitcoin,
    },
    wallet_info: {
        flex: 1,
        marginRight: 16,
    },
    wallet_name: {
        fontSize: 16,
        color: theme.colors.primary,
    },
    actions_container: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    action_button: {
        padding: 8,
    },
    loader: {
        padding: 8,
    },
    watch_only_container: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 7,
        paddingHorizontal: 4,
    },
    footer: {
        padding: 24,
        backgroundColor: theme.colors.background,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
    },
    add_button: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: theme.colors.primary,
        padding: 16,
        borderRadius: 8,
    },
    add_button_text: {
        color: theme.colors.inversePrimary,
        fontSize: 16,
        fontWeight: '600',
    },
});

export default WalletSwitcherScreen;