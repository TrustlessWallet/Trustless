import React, { useState } from 'react';
import { Keyboard, Modal, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import DateTimePicker from '@expo/ui/community/datetime-picker';
import { useTheme } from '../contexts/ThemeContext';
import TerminalSheetHeader from '../screens/TerminalSheetHeader';
import { ActionButton } from './ActionButton';
import { StyledInput } from './StyledInput';
import { Text } from './StyledText';
import { addHours, dateLabel, dayLabel, time, weekdays } from '../services/shopHours';

type Props = { value: string; disabled: boolean; onChange: (hours: string) => void };

export default function OpeningHoursField({ value, disabled, onChange }: Props) {
  const {
    theme: { colors },
  } = useTheme();
  const [adding, setAdding] = useState(false);
  return (
    <View style={styles.group}>
      <Text style={[styles.label, { color: colors.primary }]}>Opening hours (optional)</Text>
      <ActionButton
        secondary
        icon="calendar"
        label={value.trim() ? 'Add more hours' : 'Choose days and times'}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          setAdding(true);
        }}
      />
      <StyledInput
        accessibilityLabel="Opening hours (optional)"
        multiline
        submitBehavior="newline"
        placeholder={'Mo-Fr 09:00-18:00\nSa 10:00-14:00'}
        style={{ height: 'auto', minHeight: 90 }}
        autoCorrect={false}
        autoCapitalize="none"
        editable={!disabled}
        maxLength={240}
        value={value}
        onChangeText={onChange}
      />
      <Text style={{ color: colors.muted, fontSize: 12 }}>
        You can also edit hours directly, one rule per line.
      </Text>
      {adding && (
        <HoursSheet
          value={value}
          onCancel={() => setAdding(false)}
          onSave={(hours) => {
            onChange(hours);
            setAdding(false);
          }}
        />
      )}
    </View>
  );
}

type Picker = 'date' | 'open' | 'close';
function HoursSheet({
  value,
  onSave,
  onCancel,
}: {
  value: string;
  onSave: (hours: string) => void;
  onCancel: () => void;
}) {
  const {
    theme: { colors },
    isDark,
  } = useTheme();
  const [specific, setSpecific] = useState(false);
  const [days, setDays] = useState<string[]>([]);
  const [kind, setKind] = useState('Hours');
  const [picker, setPicker] = useState<Picker>();
  const [dates, setDates] = useState(() => ({
    date: new Date(),
    open: new Date(2024, 0, 15, 9),
    close: new Date(2024, 0, 15, 18),
  }));
  const open = time(dates.open),
    close = time(dates.close);
  const selector = specific ? dateLabel(dates.date) : dayLabel(days);
  const interval = kind === 'Closed' ? 'off' : kind === '24 hours' ? '00:00-24:00' : open + '-' + close;
  const next = addHours(value, selector, interval);
  const error =
    kind === 'Hours' && open === close
      ? 'Choose different times or select 24 hours.'
      : next.length > 240
      ? 'Shorten the existing hours before adding another rule.'
      : '';

  function choice(label: string, active: boolean, press: () => void) {
    return (
      <TouchableOpacity
        key={label}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        style={[styles.choice, { borderColor: active ? colors.bitcoin : colors.border }]}
        onPress={() => {
          setPicker(undefined);
          press();
        }}
      >
        <Text style={{ color: colors.primary, fontSize: 14 }}>{label}</Text>
      </TouchableOpacity>
    );
  }
  function show(field: Picker) {
    setPicker(picker === field ? undefined : field);
  }
  function control(field: Picker) {
    if (picker !== field) return null;
    const calendar = field === 'date';
    // Material's date dialog uses UTC midnight for calendar days. Clock times stay local.
    const utcDay = calendar && Platform.OS === 'android';
    const day = dates.date;
    const value = utcDay
      ? new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()))
      : dates[field];
    return (
      <DateTimePicker
        testID={'hours-' + field}
        key={field}
        mode={calendar ? 'date' : 'time'}
        value={value}
        display={Platform.OS === 'ios' ? (calendar ? 'inline' : 'spinner') : 'default'}
        themeVariant={isDark ? 'dark' : 'light'}
        accentColor={colors.bitcoin}
        onDismiss={() => {
          if (calendar) setSpecific(false);
          setPicker(undefined);
        }}
        onValueChange={(_, date) => {
          const selected = utcDay
            ? new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12)
            : date;
          setDates((previous) => ({ ...previous, [field]: selected }));
          if (Platform.OS === 'android' || calendar) setPicker(undefined);
        }}
      />
    );
  }

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <TerminalSheetHeader title="Opening hours" closeLabel="Cancel hours" onClose={onCancel} />
        <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
          <View style={styles.row}>
            {choice('Weekly', !specific, () => setSpecific(false))}
            {choice('Specific date', specific, () => {
              setSpecific(true);
              setPicker('date');
            })}
          </View>
          {specific ? (
            <>
              {choice(dateLabel(dates.date), picker === 'date', () => show('date'))}
              {control('date')}
            </>
          ) : (
            <>
              <Text style={[styles.label, { color: colors.primary }]}>Repeat on</Text>
              <View style={styles.row}>
                {weekdays.map((day) =>
                  choice(day, days.includes(day), () =>
                    setDays((prev) =>
                      prev.includes(day) ? prev.filter((item) => item !== day) : [...prev, day]
                    )
                  )
                )}
                {choice('Every day', days.length === 7, () => setDays(days.length === 7 ? [] : weekdays))}
              </View>
            </>
          )}
          <View style={styles.row}>
            {['Hours', '24 hours', 'Closed'].map((option) =>
              choice(option, kind === option, () => setKind(option))
            )}
          </View>
          {kind === 'Hours' && (
            <>
              <View style={styles.row}>
                {choice('Opens ' + open, picker === 'open', () => show('open'))}
                {choice('Closes ' + close, picker === 'close', () => show('close'))}
              </View>
              {control('open')}
              {control('close')}
              {close < open && <Text style={{ color: colors.muted }}>Closes the following day.</Text>}
            </>
          )}
          {!!selector && !error && (
            <Text style={{ color: colors.muted }} accessibilityLiveRegion="polite">
              {next}
            </Text>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={{ color: colors.primary }}>
              {error}
            </Text>
          )}
          <ActionButton label="Add hours" disabled={!selector || !!error} onPress={() => onSave(next)} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 16, paddingBottom: 52 },
  label: { fontFamily: 'SpaceMono-Bold', fontSize: 14 },
  group: { gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    flexGrow: 1,
    minHeight: 46,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
