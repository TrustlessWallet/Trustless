import React from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../types';
import SmallSheetMenu from '../components/SmallSheetMenu';

export default function AddWalletOptionsScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'AddWalletOptions'>>();
    return <SmallSheetMenu items={[
        { icon: 'plus-circle', label: 'Create wallet', onPress: () => navigation.navigate('BackupIntro') },
        { icon: 'download', label: 'Import wallet', onPress: () => navigation.navigate('RecoverWallet') },
        { icon: 'eye', label: 'Watch-only wallet', onPress: () => navigation.navigate('ImportWatchOnly') },
    ]} />;
}
