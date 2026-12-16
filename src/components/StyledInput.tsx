import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  TextInput, 
  TextInputProps, 
  StyleSheet, 
  Animated, 
  ViewStyle, 
  View 
} from 'react-native';
import { useTheme } from '../contexts/ThemeContext';

interface StyledInputProps extends TextInputProps {
  ref?: React.Ref<TextInput>;
  containerStyle?: ViewStyle;
  rightElement?: React.ReactNode;
}

export const StyledInput: React.FC<StyledInputProps> = ({
  ref,
  onFocus,
  onBlur,
  style,
  containerStyle,
  rightElement,
  placeholderTextColor,
  multiline,
  ...props
}) => {
  const { theme, isDark } = useTheme();
  const [isFocused, setIsFocused] = useState(false);
  const focusAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.timing(focusAnim, {
      toValue: isFocused ? 1 : 0,
      duration: 140,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [isFocused]);

  const handleFocus = (event: any) => {
    setIsFocused(true);
    if (onFocus) onFocus(event);
  };

  const handleBlur = (event: any) => {
    setIsFocused(false);
    if (onBlur) onBlur(event);
  };
  
  const baseContainerStyle: ViewStyle = {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.LAYOUT.radius,
    borderWidth: 1,
    alignItems: (multiline ? 'flex-start' : 'center') as 'flex-start' | 'center',
    ...(multiline ? { minHeight: theme.LAYOUT.inputHeight } : { height: theme.LAYOUT.inputHeight }),
  };

  // Animate the container's own border so input backgrounds and accessories
  // can't cover the focus indicator or clip it at the rounded corners.
  const borderColor = useMemo(
    () => focusAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [theme.colors.border, theme.colors.bitcoin],
    }),
    [focusAnim, theme.colors.border, theme.colors.bitcoin],
  );

  return (
    <Animated.View style={[styles.container, baseContainerStyle, { borderColor }, containerStyle]}>
      <TextInput
        ref={ref}
        allowFontScaling
        maxFontSizeMultiplier={1.3}
        onFocus={handleFocus}
        onBlur={handleBlur}
        multiline={multiline}
        style={[
          styles.input, 
          { color: theme.colors.primary },
          multiline && styles.multilineInput, 
          style
        ]}
        placeholderTextColor={placeholderTextColor || theme.colors.muted}
        keyboardAppearance={isDark ? 'dark' : 'light'}
        {...props}
      />
      {rightElement && (
        <View style={styles.rightElement}>
          {rightElement}
        </View>
      )}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    overflow: 'hidden',
  },
  input: {
    flex: 1,
    paddingHorizontal: 16,
    fontSize: 16,
    height: '100%',
    fontFamily: 'SpaceMono-Regular',
  },
  multilineInput: {
    paddingTop: 16,
    paddingBottom: 16,
    textAlignVertical: 'top',
  },
  rightElement: {
    paddingRight: 8,
    justifyContent: 'center',
    height: '100%',
  },
});