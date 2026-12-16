import { useAppNotice } from '../components/AppNotice';
import React, { useEffect, useState, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useNavigation, StackActions } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import { Text } from '../components/StyledText';
import { Feather } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { set_biometric_prompt_shown, authenticate_session } from '../services/authState';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'AuthCheck'>;

const AuthCheckScreen = () => {
  const appNotice = useAppNotice();
    const navigation = useNavigation<NavigationProp>();
    const { theme } = useTheme();
    const styles = useMemo(() => get_styles(theme), [theme]);
    const [is_authenticating, set_is_authenticating] = useState(false);

    const inFlight = React.useRef(false);
    const launchTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const run_authentication = async () => {
        clearTimeout(launchTimer.current);
        if (inFlight.current || !navigation.isFocused()) return;
        inFlight.current = true;
        appNotice.dismiss();
        set_is_authenticating(true);
        set_biometric_prompt_shown(true);

        try {
            const success = await authenticate_session();

            if (!navigation.isFocused()) return;
            if (success) {
                await AsyncStorage.setItem('@lastActiveTime', Date.now().toString());

                if (!navigation.isFocused()) return;
                const state = navigation.getState();
                const routes = state?.routes || [];
                const isFromBackground = routes.length >= 2 && routes[routes.length - 2].name === 'PrivacyOverlay';

                if (isFromBackground) {
                    navigation.dispatch(StackActions.pop(2));
                } else if (navigation.canGoBack()) {
                    navigation.goBack();
                } else {
                    navigation.replace('MainTabs', { screen: 'Wallet' });
                }
            } else {
                appNotice.show("Couldn’t verify your identity. Try again.");

            }
        } catch (error) {
            console.error(error);
            appNotice.show("Couldn’t verify your identity. Try again.");
        } finally {
            inFlight.current = false;
            set_is_authenticating(false);
        }
    };

    useEffect(() => {
        launchTimer.current = setTimeout(() => {
            run_authentication();
        }, 300);
        return () => clearTimeout(launchTimer.current);
    }, []);

    return (
        <View style={{ flex: 1 }}><View style={styles.container}>
            <Text style={styles.title}>Authentication required</Text>
            <Text style={styles.subtitle}>Please authenticate to access your wallet</Text>
            <TouchableOpacity
                style={styles.button}
                onPress={run_authentication}
                disabled={is_authenticating}
            >
                {is_authenticating ? (
                    <ActivityIndicator color={theme.colors.bitcoin} />
                ) : (
                    <View style={styles.button_content_row}>
                        <Feather name="unlock" size={18} color={theme.colors.inversePrimary} />
                        <Text style={styles.button_text}>
                            Authenticate
                        </Text>
                    </View>
                )}
            </TouchableOpacity>
        </View>{appNotice.pill}</View>
    );
};

const get_styles = (theme: Theme) => StyleSheet.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: theme.colors.background,
        padding: 24,
    },
    title: {
        fontSize: 24,
        fontWeight: 'bold',
        marginBottom: 8,
        textAlign: 'center',
        color: theme.colors.primary,
    },
    subtitle: {
        fontSize: 16,
        color: theme.colors.muted,
        marginBottom: 16,
        textAlign: 'center',
    },
    button: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        backgroundColor: theme.colors.primary,
        paddingVertical: 16,
        paddingHorizontal: 16,
        borderRadius: 8,
        width: '60%',
        minHeight: 56
    },
    button_text: {
        color: theme.colors.inversePrimary,
        fontSize: 16,
        fontWeight: '600',
    },
    button_content_row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
    }
});

export default AuthCheckScreen;