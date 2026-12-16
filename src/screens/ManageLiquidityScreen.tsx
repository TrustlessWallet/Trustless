import React from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../types';
import SmallSheetMenu from '../components/SmallSheetMenu';

export default function ManageLiquidityScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ManageLiquidity'>>();
    return <SmallSheetMenu items={[
        { icon: 'plus-circle', label: 'Top up', detail: 'On-chain to Lightning',
          onPress: () => navigation.replace('LightningTopUp') },
        { icon: 'minus-circle', label: 'Withdraw', detail: 'Lightning to on-chain',
          onPress: () => navigation.replace('WithdrawToOnchain') },
    ]} />;
}
