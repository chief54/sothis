import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';

export class SetBankAccountDto {
  @ApiProperty({ description: 'Paystack bank code, e.g. "058" for GTBank Ghana' })
  @IsString()
  @Length(1, 20)
  bankCode!: string;

  @ApiProperty({ description: "The bank's display name, as shown in GET /payments/banks" })
  @IsString()
  @Length(1, 150)
  bankName!: string;

  @ApiProperty()
  @IsString()
  @Matches(/^\d{6,20}$/, { message: 'accountNumber must be 6-20 digits' })
  accountNumber!: string;
}
