import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, ScrollView } from 'react-native';
import type { FocusEvent, KeyboardEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

const clearance = 20;

export function useLiquidityKeyboard() {
    const scrollViewRef = useRef<ScrollView>(null);
    const focused = useRef<FocusEvent['currentTarget'] | null>(null);
    const keyboardTop = useRef<number | null>(null);
    const offset = useRef(0);
    const revision = useRef(0);
    const [overlap, setOverlap] = useState(0);

    const reveal = useCallback(() => {
        const view = scrollViewRef.current;
        const input = focused.current;
        const top = keyboardTop.current;
        const request = ++revision.current;
        if (!view || !input || top === null) return;

        view.getNativeScrollRef()?.measureInWindow((_, y, __, height) => {
            if (request !== revision.current || !height) return;
            // Android may already have resized the sheet. Reserve only the covered portion.
            const bottom = y + height;
            setOverlap(Math.max(0, bottom - top));
            input.measureInWindow((_, inputY, __, inputHeight) => {
                if (request !== revision.current || !inputHeight) return;
                const delta = inputY + inputHeight + clearance - Math.min(bottom, top);
                if (delta > 0) view.scrollTo({ y: offset.current + delta, animated: true });
                else if (inputY < y) view.scrollTo({ y: Math.max(0, offset.current + inputY - y - clearance), animated: true });
            });
        });
    }, []);

    useEffect(() => {
        const hide = () => {
            ++revision.current;
            keyboardTop.current = null;
            setOverlap(0);
        };
        const show = ({ endCoordinates }: KeyboardEvent) => {
            if (!endCoordinates.height) return hide();
            keyboardTop.current = endCoordinates.screenY;
            reveal();
        };
        const listeners = [
            Keyboard.addListener('keyboardDidShow', show),
            Keyboard.addListener('keyboardDidHide', hide),
        ];
        if (Platform.OS === 'ios') {
            listeners.push(
                Keyboard.addListener('keyboardWillShow', show),
                Keyboard.addListener('keyboardDidChangeFrame', event => {
                    // A final frame notification can follow keyboardWillHide.
                    if (keyboardTop.current !== null) show(event);
                }),
                Keyboard.addListener('keyboardWillHide', hide),
            );
        }
        return () => {
            ++revision.current;
            listeners.forEach(listener => listener.remove());
        };
    }, [reveal]);

    const inputEvents = {
        onFocus: (event: FocusEvent) => {
            focused.current = event.currentTarget;
            keyboardTop.current = Keyboard.metrics()?.screenY ?? keyboardTop.current;
            reveal();
        },
        onBlur: () => {
            ++revision.current;
            focused.current = null;
        },
    };

    return {
        scrollViewRef, inputEvents, overlap,
        scrollEvents: {
            onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
                offset.current = event.nativeEvent.contentOffset.y;
            },
            scrollEventThrottle: 16,
            onLayout: reveal,
            // Retry once the new padding has actually increased the scroll range.
            onContentSizeChange: reveal,
        },
    };
}
