"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
    AuthFlowStateBase,
    AuthMethodRegistrationRequiredStateV2,
    AuthMethodSelectionRequiredStateV2,
    AuthMethodVerificationRequiredStateV2,
    CodeRequiredStateV2,
    CompletedStateV2,
    MFAVerificationRequiredStateV2,
    PasswordRequiredStateV2,
} from "@azure/msal-browser/custom-auth";
import type { CustomAuthAccountData } from "@azure/msal-browser/custom-auth";
import { AuthStepLayout } from "../components/AuthStepLayout";
import { PasswordForm } from "../components/forms/PasswordForm";
import { CodeForm } from "../components/forms/CodeForm";
import { V2AuthMethodFlow } from "./V2AuthMethodFlow";
import type { V2FieldErrors } from "./utils/getV2ErrorMessage";
import { handleV2Result, type V2FlowResult, type V2ResultOperation } from "./utils/handleV2Result";
import type { AuthFlowProps, InitialCredentials } from "../types";

type V2SignInFlowProps = Omit<Extract<AuthFlowProps, { version: "v2"; action: "signIn" }>, "version" | "action">;

function getThrownErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "An unexpected sign-in error occurred.";
}

export function startV2SignIn(app: AuthFlowProps["app"], credentials: InitialCredentials) {
    return app.signInV2({
        username: credentials.username,
    });
}

export function V2SignInFlow({
    initialResult,
    onCancel,
    onCompleted,
}: V2SignInFlowProps) {
    const handledInitialResult = useRef(false);
    const onCompletedRef = useRef(onCompleted);
    const [code, setCode] = useState("");
    const [error, setError] = useState("");
    const [fieldErrors, setFieldErrors] = useState<V2FieldErrors>({});
    const [loading, setLoading] = useState(false);
    const [resendLoading, setResendLoading] = useState(false);
    const [authMethodBusy, setAuthMethodBusy] = useState(false);
    const [resendCountdown, setResendCountdown] = useState(0);
    const [signInState, setSignInState] = useState<AuthFlowStateBase | null>(null);

    const complete = useCallback((state: CompletedStateV2, account?: CustomAuthAccountData) => {
        setSignInState(state);
        setCode("");
        setFieldErrors({});
        setResendCountdown(0);
        onCompletedRef.current(account);
    }, []);

    const handleResult = useCallback((result: V2FlowResult, operation?: V2ResultOperation) => {
        return handleV2Result(result, {
            flow: "signIn",
            setState: setSignInState,
            setError,
            setFieldErrors,
            clearInputs: () => setCode(""),
            startResendCountdown: () => setResendCountdown(30),
            stopResendCountdown: () => setResendCountdown(0),
            complete,
        }, operation);
    }, [complete]);

    useEffect(() => {
        onCompletedRef.current = onCompleted;
    }, [onCompleted]);

    useEffect(() => {
        if (handledInitialResult.current) {
            return;
        }

        handledInitialResult.current = true;
        setCode("");
        setError("");
        setFieldErrors({});
        setSignInState(null);
        setResendCountdown(0);
        setLoading(true);

        void handleResult(initialResult)
            .catch((caughtError: unknown) => setError(getThrownErrorMessage(caughtError)))
            .finally(() => setLoading(false));
    }, [handleResult, initialResult]);

    useEffect(() => {
        if (resendCountdown <= 0) {
            return;
        }

        const timer = window.setInterval(() => {
            setResendCountdown((current) => Math.max(0, current - 1));
        }, 1000);

        return () => window.clearInterval(timer);
    }, [resendCountdown]);

    const handleCancel = () => {
        setCode("");
        setFieldErrors({});
        onCancel();
    };

    const handlePasswordSubmit = async (password: string) => {
        if (!(signInState instanceof PasswordRequiredStateV2)) {
            setError("Restart sign-in before submitting a password.");
            return;
        }

        setError("");
        setFieldErrors({});
        setLoading(true);
        try {
            const result = await signInState.submitPassword(password);
            await handleResult(result, { type: "submit", state: signInState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handleCodeSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (!(signInState instanceof CodeRequiredStateV2)) {
            setError("Restart sign-in before submitting a verification code.");
            return;
        }

        setError("");
        setFieldErrors({});
        setLoading(true);
        try {
            const result = await signInState.submitCode(code);

            await handleResult(result, { type: "submitCode", state: signInState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handleResendCode = async (event: FormEvent) => {
        event.preventDefault();
        if (!(signInState instanceof CodeRequiredStateV2)) {
            setError("Restart sign-in before requesting another code.");
            return;
        }

        setError("");
        setFieldErrors({});
        setResendLoading(true);
        try {
            const result = await signInState.resendCode();

            await handleResult(result, { type: "resend", state: signInState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setResendLoading(false);
        }
    };

    let content;
    if (signInState instanceof PasswordRequiredStateV2) {
        content = (
            <PasswordForm
                onSubmit={handlePasswordSubmit}
                passwordError={fieldErrors.password}
                onPasswordChange={() => setFieldErrors({})}
                noValidate
                loading={loading}
                submitButtonText="Sign In"
                submitButtonLoadingText="Signing in..."
            />
        );
    } else if (
        signInState instanceof AuthMethodSelectionRequiredStateV2 ||
        signInState instanceof MFAVerificationRequiredStateV2 ||
        signInState instanceof AuthMethodRegistrationRequiredStateV2 ||
        signInState instanceof AuthMethodVerificationRequiredStateV2
    ) {
        content = (
            <V2AuthMethodFlow
                flow="signIn"
                state={signInState}
                onStateChange={setSignInState}
                onCompleted={complete}
                onErrorChange={setError}
                onBusyChange={setAuthMethodBusy}
            />
        );
    } else if (signInState instanceof CodeRequiredStateV2) {
        content = (
            <CodeForm
                onSubmit={handleCodeSubmit}
                code={code}
                setCode={setCode}
                loading={loading}
                onResendCode={handleResendCode}
                resendCountdown={resendCountdown}
                resendLoading={resendLoading}
                sentTo={signInState.sentTo}
                channel={signInState.channel}
                codeLength={signInState.codeLength}
                showDeliveryHint
                noValidate
            />
        );
    } else if (signInState instanceof CompletedStateV2) {
        content = <div className="auth-signed-in-message">Sign-in completed.</div>;
    } else {
        content = loading ? <p>Starting sign-in...</p> : null;
    }

    return (
        <AuthStepLayout
            title="V2 Sign In"
            error={error}
            busy={loading || resendLoading || authMethodBusy}
            onCancel={handleCancel}
        >
            {content}
        </AuthStepLayout>
    );
}

export default V2SignInFlow;
