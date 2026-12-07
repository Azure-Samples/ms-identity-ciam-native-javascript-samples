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
    NewPasswordRequiredStateV2,
    SignInContinuationStateV2,
} from "@azure/msal-browser/custom-auth";
import type { AuthenticationMethodV2, CustomAuthAccountData } from "@azure/msal-browser/custom-auth";
import { AuthStepLayout } from "../components/AuthStepLayout";
import { PasswordForm } from "../components/forms/PasswordForm";
import { CodeForm } from "../components/forms/CodeForm";
import { MethodSelectionForm } from "../components/forms/MethodSelectionForm";
import { handleV2Result, type V2FlowResult, type V2ResultOperation } from "./utils/handleV2Result";
import { V2AuthMethodFlow } from "./V2AuthMethodFlow";
import type { AuthFlowProps } from "../types";

type V2ResetPasswordFlowProps = Omit<
    Extract<AuthFlowProps, { version: "v2"; action: "resetPassword" }>,
    "version" | "action"
>;

function getThrownErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "An unexpected password reset error occurred.";
}

export function startV2ResetPassword(app: AuthFlowProps["app"], username: string) {
    return app.resetPasswordV2({
        username,
    });
}

export function V2ResetPasswordFlow({
    initialResult,
    onCancel,
    onCompleted,
}: V2ResetPasswordFlowProps) {
    const handledInitialResult = useRef(false);
    const onCompletedRef = useRef(onCompleted);
    const [code, setCode] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const [resendLoading, setResendLoading] = useState(false);
    const [authMethodBusy, setAuthMethodBusy] = useState(false);
    const [isPostResetMfa, setIsPostResetMfa] = useState(false);
    const [resendCountdown, setResendCountdown] = useState(0);
    const [resetState, setResetState] = useState<AuthFlowStateBase | null>(null);

    const complete = useCallback((state: CompletedStateV2, account?: CustomAuthAccountData) => {
        setResetState(state);
        setCode("");
        setResendCountdown(0);
        onCompletedRef.current(account);
    }, []);

    const handleResult = useCallback(async function processResult(
        result: V2FlowResult,
        operation?: V2ResultOperation,
    ): Promise<void> {
        await handleV2Result(result, {
            flow: "resetPassword",
            setState: (state, previousState) => {
                if (state.stateType === "authMethodSelectionRequired") {
                    setIsPostResetMfa(
                        previousState !== undefined && previousState.stateType !== "authMethodSelectionRequired",
                    );
                }
                setResetState(state);
            },
            setError,
            clearInputs: () => setCode(""),
            startResendCountdown: () => setResendCountdown(30),
            stopResendCountdown: () => setResendCountdown(0),
            complete,
            continueSignIn: async (state) => {
                setResetState(state);
                await processResult(await state.signIn(), { type: "submit", state });
            },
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
        setResetState(null);
        setIsPostResetMfa(false);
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
        onCancel();
    };

    const continueSignIn = async (continuationState: SignInContinuationStateV2) => {
        setResetState(continuationState);
        setError("");
        setLoading(true);
        try {
            const result = await continuationState.signIn();
            await handleResult(result, { type: "submit", state: continuationState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handleMethodSubmit = async (method: AuthenticationMethodV2) => {
        if (!(resetState instanceof AuthMethodSelectionRequiredStateV2)) {
            setError("Restart password reset before selecting a verification method.");
            return;
        }

        setError("");
        setLoading(true);
        try {
            const result = await resetState.selectAuthMethod(method);
            await handleResult(result, { type: "submit", state: resetState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handleCodeSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (!(resetState instanceof CodeRequiredStateV2)) {
            setError("Restart password reset before submitting a verification code.");
            return;
        }

        setError("");
        setLoading(true);
        try {
            const result = await resetState.submitCode(code);
            await handleResult(result, { type: "submitCode", state: resetState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handleResendCode = async (event: FormEvent) => {
        event.preventDefault();
        if (!(resetState instanceof CodeRequiredStateV2)) {
            setError("Restart password reset before requesting another code.");
            return;
        }

        setError("");
        setResendLoading(true);
        try {
            const result = await resetState.resendCode();
            await handleResult(result, { type: "resend", state: resetState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setResendLoading(false);
        }
    };

    const handleNewPasswordSubmit = async (newPassword: string) => {
        if (!(resetState instanceof NewPasswordRequiredStateV2)) {
            setError("Restart password reset before submitting a new password.");
            return;
        }

        setError("");
        setLoading(true);
        try {
            const result = await resetState.submitNewPassword(newPassword);
            await handleResult(result, { type: "submit", state: resetState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    let content;
    if (resetState instanceof AuthMethodSelectionRequiredStateV2 && !isPostResetMfa) {
        content = (
            <MethodSelectionForm
                options={resetState.methods.map((method) => ({
                    value: method.id,
                    label: `${method.type}${method.hint ? ` (${method.hint})` : ""}`,
                }))}
                onSubmit={async (id) => {
                    const method = resetState.methods.find((item) => item.id === id);
                    if (!method) {
                        setError("The selected verification method is no longer available.");
                        return;
                    }
                    await handleMethodSubmit(method);
                }}
                loading={loading}
                description="Choose how to receive your verification code:"
                submitText="Send code"
                submittingText="Sending..."
            />
        );
    } else if (resetState instanceof CodeRequiredStateV2) {
        content = (
            <CodeForm
                onSubmit={handleCodeSubmit}
                code={code}
                setCode={setCode}
                loading={loading}
                onResendCode={handleResendCode}
                resendCountdown={resendCountdown}
                resendLoading={resendLoading}
                sentTo={resetState.sentTo}
                channel={resetState.channel}
                codeLength={resetState.codeLength}
                showDeliveryHint
                noValidate
            />
        );
    } else if (resetState instanceof NewPasswordRequiredStateV2) {
        content = (
            <PasswordForm
                onSubmit={handleNewPasswordSubmit}
                loading={loading}
                passwordLabel="New password"
                passwordPlaceholder="Enter new password"
                autoComplete="new-password"
                submitButtonText="Set New Password"
                submitButtonLoadingText="Setting password..."
                noValidate
            />
        );
    } else if (
        resetState instanceof AuthMethodSelectionRequiredStateV2 ||
        resetState instanceof MFAVerificationRequiredStateV2 ||
        resetState instanceof AuthMethodRegistrationRequiredStateV2 ||
        resetState instanceof AuthMethodVerificationRequiredStateV2
    ) {
        content = (
            <V2AuthMethodFlow
                flow="resetPassword"
                state={resetState}
                onStateChange={setResetState}
                onCompleted={complete}
                onSignInContinuation={continueSignIn}
                onErrorChange={setError}
                onBusyChange={setAuthMethodBusy}
            />
        );
    } else if (resetState instanceof SignInContinuationStateV2) {
        content = loading ? (
            <p>Completing sign-in...</p>
        ) : (
            <button type="button" className="auth-button" onClick={() => void continueSignIn(resetState)}>
                Retry sign-in
            </button>
        );
    } else if (resetState instanceof CompletedStateV2) {
        content = <div className="auth-signed-in-message">Password reset completed.</div>;
    } else {
        content = loading ? <p>Starting password reset...</p> : null;
    }

    return (
        <AuthStepLayout
            title="V2 Reset Password"
            error={error}
            busy={loading || resendLoading || authMethodBusy}
            onCancel={handleCancel}
        >
            {content}
        </AuthStepLayout>
    );
}

export default V2ResetPasswordFlow;
