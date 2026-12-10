import type {
    AttributesRequiredStateV2,
    AuthFlowStateBase,
    AuthMethodRegistrationRequiredStateV2,
    AuthMethodSelectionRequiredStateV2,
    AuthMethodVerificationRequiredStateV2,
    CodeRequiredStateV2,
    CompletedStateV2,
    CustomAuthAccountData,
    CustomAuthResultV2,
    ExistingAccountCodeRequiredStateV2,
    ExistingAccountPasswordRequiredStateV2,
    FailedStateV2,
    MFAVerificationRequiredStateV2,
    NewPasswordRequiredStateV2,
    PasswordRequiredStateV2,
    SignInContinuationStateV2,
} from "@azure/msal-browser/custom-auth";
import {
    formatV2ErrorPresentation,
    getV2ErrorPresentation,
    getV2FieldErrors,
    type V2FieldErrors,
} from "./getV2ErrorMessage";
import type { AuthAction } from "../../types";

type V2InteractiveState =
    | PasswordRequiredStateV2
    | ExistingAccountPasswordRequiredStateV2
    | CodeRequiredStateV2
    | ExistingAccountCodeRequiredStateV2
    | AttributesRequiredStateV2
    | NewPasswordRequiredStateV2
    | AuthMethodSelectionRequiredStateV2
    | AuthMethodRegistrationRequiredStateV2
    | AuthMethodVerificationRequiredStateV2
    | MFAVerificationRequiredStateV2;

type V2FlowState = V2InteractiveState | SignInContinuationStateV2 | CompletedStateV2 | FailedStateV2;

export type V2FlowResult = CustomAuthResultV2<V2FlowState, CustomAuthAccountData | void>;

export interface V2ResultOperation {
    type: "submit" | "submitCode" | "submitAttributes" | "resend";
    state: AuthFlowStateBase;
}

export interface V2ResultContext {
    flow: AuthAction;
    setState(state: AuthFlowStateBase, previousState?: AuthFlowStateBase): void;
    setError(error: string): void;
    setFieldErrors?(errors: V2FieldErrors): void;
    clearInputs(): void;
    clearRegistration?(): void;
    startResendCountdown(): void;
    stopResendCountdown(): void;
    complete(state: CompletedStateV2, account?: CustomAuthAccountData): void;
    continueSignIn?(state: SignInContinuationStateV2): Promise<void>;
}

const FORM_STATES_BY_FLOW: Readonly<Record<AuthAction, readonly V2InteractiveState["stateType"][]>> = {
    signIn: [
        "passwordRequired",
        "codeRequired",
        "authMethodSelectionRequired",
        "authMethodRegistrationRequired",
        "authMethodVerificationRequired",
        "mfaVerificationRequired",
    ],
    signUp: [
        "passwordRequired",
        "existingAccountPasswordRequired",
        "codeRequired",
        "existingAccountCodeRequired",
        "attributesRequired",
        "authMethodSelectionRequired",
        "authMethodRegistrationRequired",
        "authMethodVerificationRequired",
        "mfaVerificationRequired",
    ],
    resetPassword: [
        "codeRequired",
        "newPasswordRequired",
        "authMethodSelectionRequired",
        "authMethodRegistrationRequired",
        "authMethodVerificationRequired",
        "mfaVerificationRequired",
    ],
};

const FLOW_LABELS: Readonly<Record<AuthAction, string>> = {
    signIn: "Sign-in",
    signUp: "Sign-up",
    resetPassword: "Password reset",
};

/** Routes a V2 result to the flow's existing forms or completion callbacks. Failed submissions retain their form unless sign-up attributes require a restart. */
export async function handleV2Result(
    result: V2FlowResult,
    context: V2ResultContext,
    operation?: V2ResultOperation,
): Promise<void> {
    const state = result.state;
    const unsupportedMessage = `${FLOW_LABELS[context.flow]} returned an unsupported state.`;
    const wasSelectingMethod = operation?.state.stateType === "authMethodSelectionRequired";
    let shouldStopResendCountdown = wasSelectingMethod && context.flow !== "signIn";
    let shouldClearRegistration = wasSelectingMethod && context.flow === "resetPassword";
    let isCodeVerificationStep = false;

    switch (state.stateType) {
        case "failed": {
            const presentation = getV2ErrorPresentation(result.error);
            let message = formatV2ErrorPresentation(presentation);
            context.setFieldErrors?.(getV2FieldErrors(presentation));
            const isAttributeSubmission = operation?.type === "submitAttributes";
            const isNewAccountCodeSubmission =
                operation?.type === "submitCode" && operation.state.stateType === "codeRequired";
            const hasAttributeError =
                presentation.invalidAttributes.length > 0 ||
                presentation.requiredAttributes.length > 0 ||
                presentation.innerErrorCode === "attributeValidationError";

            if (context.flow === "signUp" && (isAttributeSubmission || isNewAccountCodeSubmission) && hasAttributeError) {
                context.setState(state, operation?.state);
                context.clearInputs();
                context.stopResendCountdown();
                message += " Restart sign-up to correct the profile attributes.";
            }
            context.setError(message);
            return;
        }
        case "completed":
            context.clearInputs();
            context.stopResendCountdown();
            context.complete(state, result.data || undefined);
            return;
        case "signInContinuation":
            if (!context.continueSignIn) {
                context.setError(unsupportedMessage);
                return;
            }
            context.clearInputs();
            context.clearRegistration?.();
            context.stopResendCountdown();
            await context.continueSignIn(state);
            return;
        case "passwordRequired":
        case "existingAccountPasswordRequired":
        case "attributesRequired":
        case "newPasswordRequired":
            break;
        case "codeRequired":
        case "existingAccountCodeRequired":
        case "mfaVerificationRequired":
            isCodeVerificationStep = true;
            break;
        case "authMethodSelectionRequired":
        case "authMethodRegistrationRequired":
            shouldStopResendCountdown = context.flow !== "signIn";
            shouldClearRegistration = context.flow === "resetPassword";
            break;
        case "authMethodVerificationRequired":
            shouldStopResendCountdown = true;
            shouldClearRegistration = true;
            isCodeVerificationStep = true;
            break;
        default:
            context.setError(unsupportedMessage);
            return;
    }

    if (!FORM_STATES_BY_FLOW[context.flow].includes(state.stateType)) {
        context.setError(unsupportedMessage);
        return;
    }

    context.clearInputs();
    context.setFieldErrors?.({});
    context.setState(state, operation?.state);
    if (shouldStopResendCountdown) {
        context.stopResendCountdown();
    }
    if (shouldClearRegistration) {
        context.clearRegistration?.();
    }
    if (operation?.type === "resend" && isCodeVerificationStep) {
        context.startResendCountdown();
    }
}
