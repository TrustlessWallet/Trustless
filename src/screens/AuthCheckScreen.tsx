import { ActionButton } from '../components/ActionButton';
import { useAppNotice } from '../components/AppNotice';
import React, { useEffect, useState, useMemo } from 'react';
import { AppState, View, StyleSheet } from 'react-native';
import { useNavigation, StackActions, usePreventRemove } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import { Text } from '../components/StyledText';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { begin_biometric_prompt, authenticate_session } from '../services/authState';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'AuthCheck'>;

const AuthCheckScreen = () => {
    const appNotice = useAppNotice();
    const navigation = useNavigation<NavigationProp>();
    const { theme } = useTheme();
    const styles = useMemo(() => get_styles(theme), [theme]);
    const [is_authenticating, set_is_authenticating] = useState(false);

    const [verified, setVerified] = useState(false);
    const generation = React.useRef(0);

    // Block back, pop and reset while locked. Never replay a cancelled action.
    usePreventRemove(!verified, () => {});
    useEffect(() => {
        if (!verified) return;
        if (!navigation.isFocused() || AppState.currentState === 'background') {
            setVerified(false);
            return;
        }
        const { routes, index } = navigation.getState();
        if (index >= 2 && routes[index - 1].name === 'PrivacyOverlay') {
            navigation.dispatch(StackActions.pop(2));
        } else if (navigation.canGoBack()) {
            navigation.goBack();
        } else {
            navigation.replace('MainTabs', { screen: 'Wallet' });
        }
    }, [verified, navigation]);

    const inFlight = React.useRef(false);
    const launchTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const run_authentication = async () => {
        clearTimeout(launchTimer.current);
        if (inFlight.current || verified || !navigation.isFocused() || AppState.currentState === 'background') return;
        const attempt = generation.current;
        const current = () => generation.current === attempt && navigation.isFocused() && AppState.currentState !== 'background';
        inFlight.current = true;
        appNotice.dismiss();
        set_is_authenticating(true);
        const endPrompt = begin_biometric_prompt();

        try {
            const success = await authenticate_session();

            if (!current()) return;
            if (!success) {
                appNotice.show("Couldn’t verify your identity. Try again.");
                return;
            }
            await AsyncStorage.setItem('@lastActiveTime', Date.now().toString());
            if (current()) setVerified(true);
        } catch {
            if (current()) appNotice.show("Couldn’t verify your identity. Try again.");
        } finally {
            endPrompt();
            inFlight.current = false;
            set_is_authenticating(false);
        }
    };

    useEffect(() => {
        launchTimer.current = setTimeout(() => {
            run_authentication();
        }, 300);
        // System authentication can briefly mark the app inactive. A real
        // background transition invalidates any pending result instead.
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'background') {
                generation.current++;
                clearTimeout(launchTimer.current);
                setVerified(false);
            }
        });
        return () => {
            generation.current++;
            subscription.remove();
            clearTimeout(launchTimer.current);
        };
    }, []);

    return (
        <View style={{ flex: 1 }}><View style={styles.container}>
            <Text style={styles.title}>Authentication required</Text>
            <Text style={styles.subtitle}>Please authenticate to access your wallet</Text>
            <ActionButton label="Authenticate" icon="unlock" busy={is_authenticating} onPress={run_authentication} />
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
});

export default AuthCheckScreen;