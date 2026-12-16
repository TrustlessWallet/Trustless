import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { formatBitcoinAddressShort, transactionCounterparty, transactionDisplay } from '../constants/format';
import { useTheme } from '../contexts/ThemeContext';
import type { LightningTransaction, Transaction } from '../types';
import { Text } from './StyledText';

type Props = {
  transaction: Transaction | LightningTransaction;
  addresses: ReadonlySet<string>;
  hidden: boolean;
  onPress: () => void;
};

export default function TransactionRow({ transaction, addresses, hidden, onPress }: Props) {
  const {
    theme: { colors },
  } = useTheme();
  const outgoing = transaction.type === 'send';
  const { status, date, amount, description } = transactionDisplay(transaction);
  const address = 'paymentHash' in transaction ? null : transactionCounterparty(transaction, addresses);
  const counterparty =
    address === null
      ? description
      : `${outgoing ? 'To' : 'From'} ${
          address === 'Multiple addresses' ? address : formatBitcoinAddressShort(address)
        }`;
  const secondary = [styles.secondary, { color: colors.muted }];
  return (
    <TouchableOpacity
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.row, { borderColor: colors.border }]}
    >
      <Feather name={outgoing ? 'arrow-up' : 'arrow-down'} size={21} color={colors.primary} />
      <View style={styles.body}>
        <View style={styles.line}>
          <Text style={styles.title}>{outgoing ? 'Send' : 'Receive'}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={styles.amount}>
            {hidden ? (
              '*******'
            ) : (
              <>
                {amount} <Text style={{ color: colors.bitcoin }}>₿</Text>
              </>
            )}
          </Text>
        </View>
        <Text style={secondary} numberOfLines={1} ellipsizeMode="middle">
          {counterparty}
        </Text>
        <View style={styles.line}>
          <Text style={[secondary, styles.date]}>{date}</Text>
          <Text style={[secondary, status === 'Failed' && { color: colors.primary, fontWeight: 'bold' }]}>
            {status}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 14, paddingVertical: 15, paddingHorizontal: 20, borderBottomWidth: 1 },
  body: { flex: 1, gap: 4 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  title: { fontSize: 16 },
  amount: { fontSize: 16, flexShrink: 1 },
  secondary: { fontSize: 13, lineHeight: 18 },
  date: { flexShrink: 1 },
});
