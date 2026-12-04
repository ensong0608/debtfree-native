import { useState, type ReactNode } from 'react';
import {
  StyleSheet,
  useWindowDimensions,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Text, TextInput, View, useNativeAppearance } from './NativeAppearance';

export const NARROW_VIEWPORT_BREAKPOINT = 360;

export function useIsNarrowViewport(breakpoint = NARROW_VIEWPORT_BREAKPOINT): boolean {
  const { width } = useWindowDimensions();
  return width < breakpoint;
}

export type FormFieldProps = Omit<TextInputProps, 'style'> & {
  label?: string;
  required?: boolean;
  optional?: boolean;
  prefix?: string;
  suffix?: string;
  error?: string | null;
  helper?: string | null;
  containerStyle?: StyleProp<ViewStyle>;
  boxStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  labelStyle?: StyleProp<TextStyle>;
  rightAccessory?: ReactNode;
};

/**
 * Shared uniform textbox primitive across BitLess forms and editors.
 * Keeps height, padding, border, radius, label spacing, prefix/suffix alignment,
 * focus/error states, and narrow-width contrast consistent across Light, Dark, and Cyan themes.
 */
export function FormField({
  label,
  required,
  optional,
  prefix,
  suffix,
  error,
  helper,
  containerStyle,
  boxStyle,
  inputStyle,
  labelStyle,
  rightAccessory,
  onFocus,
  onBlur,
  placeholderTextColor,
  editable = true,
  ...inputProps
}: FormFieldProps) {
  const { palette, isLight } = useNativeAppearance();
  const [focused, setFocused] = useState(false);

  const hasError = Boolean(error && error.trim().length > 0);
  const errorColor = isLight ? '#C94430' : '#F08B78';
  const borderColor = hasError
    ? errorColor
    : focused
      ? palette.brand
      : palette.border;

  const labelText = label
    ? `${label}${required ? ' *' : optional ? ' (Optional)' : ''}`
    : null;

  return (
    <View style={[styles.container, containerStyle]}>
      {labelText ? (
        <Text
          style={[
            styles.label,
            { color: hasError ? errorColor : palette.muted },
            labelStyle,
          ]}
        >
          {labelText}
        </Text>
      ) : null}
      <View
        style={[
          styles.box,
          {
            backgroundColor: palette.surface,
            borderColor,
            opacity: editable ? 1 : 0.72,
          },
          focused ? styles.boxFocused : null,
          boxStyle,
        ]}
      >
        {prefix ? (
          <Text style={[styles.affix, { color: palette.muted, marginRight: 6 }]}>
            {prefix}
          </Text>
        ) : null}
        <TextInput
          {...inputProps}
          editable={editable}
          placeholderTextColor={placeholderTextColor ?? palette.muted}
          onFocus={event => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={event => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[
            styles.input,
            { color: palette.text },
            inputStyle,
          ]}
        />
        {suffix ? (
          <Text style={[styles.affix, { color: palette.muted, marginLeft: 6 }]}>
            {suffix}
          </Text>
        ) : null}
        {rightAccessory}
      </View>
      {hasError ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: errorColor }]}>
          {error}
        </Text>
      ) : helper ? (
        <Text style={[styles.helper, { color: palette.muted }]}>{helper}</Text>
      ) : null}
    </View>
  );
}

/**
 * Responsive row for paired form fields: side-by-side on standard widths,
 * automatically stacked vertically on narrow viewports (<360dp) so labels/values never clip.
 */
export function FormFieldRow({
  children,
  gap = 10,
  breakpoint = NARROW_VIEWPORT_BREAKPOINT,
  style,
}: {
  children: ReactNode;
  gap?: number;
  breakpoint?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const isNarrow = useIsNarrowViewport(breakpoint);
  return (
    <View
      style={[
        {
          flexDirection: isNarrow ? 'column' : 'row',
          alignItems: isNarrow ? 'stretch' : 'flex-start',
          gap,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 5,
    minWidth: 0,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    minWidth: 0,
  },
  boxFocused: {
    borderWidth: 1.5,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 0,
    fontSize: 15,
    fontWeight: '600',
  },
  affix: {
    fontSize: 15,
    fontWeight: '600',
  },
  error: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  helper: {
    fontSize: 12,
    lineHeight: 16,
  },
});
